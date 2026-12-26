/**
 * Supabase-compatible query builder over Cloudflare D1 (SQLite).
 *
 * Implements the subset of PostgREST / @supabase/supabase-js used across
 * playcounters:
 *  - .select(cols, { count, head })
 *  - .insert(rows) / .upsert(rows, { onConflict, ignoreDuplicates })
 *  - .update(patch) / .delete()
 *  - .eq / .neq / .gt / .gte / .lt / .lte / .is / .not / .in / .or
 *  - .order / .limit / .range / .single / .maybeSingle
 *
 * Also reproduces Postgres triggers & column conventions:
 *  - Auto-serialises/deserialises JSON & array columns
 *  - Normalises timestamps to canonical UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ)
 *  - Auto-generates UUID for users.id on insert/upsert
 *  - Resolves plays.artist_key & plays.track_key via artist_aliases/track_aliases
 *  - Assigns artist_genres.shade rotation (0-8) on insert or family change
 *  - Chunks .in() and multi-row writes to stay well under D1's 100-param limit
 */

import { normArtist, normTrack, normIso } from './norm.js';

export const JSON_COLS = {
  users: new Set(['apple_state', 'apple_replay', 'ytm_state']),
  track_credits: new Set(['artists', 'artist_keys']),
  radio_notes: new Set(['body']),
  previews: new Set(['genres']),
};

export const TS_COLS = new Set([
  'played_at', 'last_synced_at', 'last_played_at', 'created_at',
  'listenbrainz_cursor', 'fetched_at', 'updated_at', 'expires_at',
  'taken_at', 'last_requested_at',
]);

export const PRIMARY_KEYS = {
  users: ['id'],
  plays: ['user_id', 'played_at'],
  covers: ['kind', 'artist', 'name'],
  artist_genres: ['artist'],
  yt_estimate: ['user_id', 'window_start'],
  yt_anchor: ['user_id', 'window_start', 'artist_key', 'track_key'],
  artist_aliases: ['alias_key'],
  track_aliases: ['artist_key', 'alias_key'],
  track_credits: ['artist_key', 'track_key'],
  credit_exclusions: ['artist_key', 'pattern'],
  radio_notes: ['key'],
  track_features: ['key'],
  app_tokens: ['key'],
  previews: ['key'],
};

const VALID_IDENT = /^[a-z_][a-z0-9_]*$/i;
function safeCol(col) {
  const c = String(col).trim();
  if (!VALID_IDENT.test(c)) throw new Error(`Invalid SQL identifier: ${c}`);
  return c;
}

function encodeVal(table, col, val) {
  if (val === undefined) return null;
  if (val === null) return null;
  if (JSON_COLS[table]?.has(col)) {
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  if (TS_COLS.has(col)) {
    return normIso(val);
  }
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

export function decodeRow(table, row) {
  if (!row || typeof row !== 'object') return row;
  const jsonSet = JSON_COLS[table];
  if (!jsonSet) return row;
  const out = { ...row };
  for (const col of jsonSet) {
    if (col in out && typeof out[col] === 'string') {
      try {
        out[col] = JSON.parse(out[col]);
      } catch {
        // leave as-is if already plain text
      }
    }
  }
  return out;
}

function parseCols(selectSpec) {
  if (!selectSpec || selectSpec.trim() === '*') return '*';
  return selectSpec
    .split(',')
    .map((s) => safeCol(s))
    .join(', ');
}

function parseOrExpr(expr, table, params) {
  // Supports PostgREST syntax like "ms_played.gte.30000,source.eq.youtube"
  const parts = String(expr).split(',').map((s) => s.trim()).filter(Boolean);
  const clauses = [];
  for (const part of parts) {
    const m = part.match(/^([a-z_][a-z0-9_]*)\.(eq|neq|gt|gte|lt|lte|is)\.(.*)$/i);
    if (!m) throw new Error(`Unsupported .or() clause: ${part}`);
    const [, col, op, rawVal] = m;
    safeCol(col);
    if (op === 'is') {
      if (rawVal === 'null') clauses.push(`${col} IS NULL`);
      else if (rawVal === 'true') clauses.push(`${col} = 1`);
      else if (rawVal === 'false') clauses.push(`${col} = 0`);
      else throw new Error(`Unsupported .or() is value: ${rawVal}`);
    } else {
      const sqlOp = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
      let val = rawVal;
      if (/^-?\d+(\.\d+)?$/.test(rawVal) && !TS_COLS.has(col)) val = Number(rawVal);
      else if (TS_COLS.has(col)) val = normIso(rawVal);
      clauses.push(`${col} ${sqlOp} ?`);
      params.push(val);
    }
  }
  return clauses.length ? `(${clauses.join(' OR ')})` : '1=1';
}

export async function loadAliasMaps(d1) {
  const [aa, ta] = await Promise.all([
    d1.prepare('SELECT alias_key, canonical_key FROM artist_aliases').all(),
    d1.prepare('SELECT artist_key, alias_key, canonical_key FROM track_aliases').all(),
  ]);
  const artistMap = new Map((aa.results ?? []).map((r) => [r.alias_key, r.canonical_key]));
  const trackMap = new Map((ta.results ?? []).map((r) => [`${r.artist_key}\u0000${r.alias_key}`, r.canonical_key]));
  return {
    trackMap,
    resolveArtist(artist) {
      const k = normArtist(artist);
      return artistMap.get(k) ?? k;
    },
    resolveTrack(track, artist) {
      const ak = this.resolveArtist(artist);
      const tk = normTrack(track, artist);
      if (tk == null) return null;
      return trackMap.get(`${ak}\u0000${tk}`) ?? tk;
    },
  };
}

export class D1QueryBuilder {
  constructor(d1, table) {
    this._d1 = d1;
    this._table = safeCol(table);
    this._op = 'select';
    this._selectCols = '*';
    this._selectOpts = {};
    this._returning = null;
    this._payload = null;
    this._upsertOpts = {};
    this._filters = [];
    this._orders = [];
    this._limit = null;
    this._offset = null;
    this._single = null; // null | 'single' | 'maybeSingle'
  }

  select(cols = '*', opts = {}) {
    if (this._op === 'select') {
      this._selectCols = cols;
      this._selectOpts = opts || {};
    } else {
      this._returning = cols;
    }
    return this;
  }

  insert(rows) {
    this._op = 'insert';
    this._payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  upsert(rows, opts = {}) {
    this._op = 'upsert';
    this._payload = Array.isArray(rows) ? rows : [rows];
    this._upsertOpts = opts || {};
    return this;
  }

  update(patch) {
    this._op = 'update';
    this._payload = patch;
    return this;
  }

  delete() {
    this._op = 'delete';
    return this;
  }

  eq(col, val) { this._filters.push({ type: 'cmp', col: safeCol(col), op: '=', val }); return this; }
  neq(col, val) { this._filters.push({ type: 'cmp', col: safeCol(col), op: '<>', val }); return this; }
  gt(col, val) { this._filters.push({ type: 'cmp', col: safeCol(col), op: '>', val }); return this; }
  gte(col, val) { this._filters.push({ type: 'cmp', col: safeCol(col), op: '>=', val }); return this; }
  lt(col, val) { this._filters.push({ type: 'cmp', col: safeCol(col), op: '<', val }); return this; }
  lte(col, val) { this._filters.push({ type: 'cmp', col: safeCol(col), op: '<=', val }); return this; }
  is(col, val) { this._filters.push({ type: 'is', col: safeCol(col), val }); return this; }
  not(col, op, val) { this._filters.push({ type: 'not', col: safeCol(col), op, val }); return this; }
  in(col, vals) { this._filters.push({ type: 'in', col: safeCol(col), vals: Array.isArray(vals) ? vals : [] }); return this; }
  or(expr) { this._filters.push({ type: 'or', expr }); return this; }

  order(col, opts = {}) {
    this._orders.push({ col: safeCol(col), asc: opts?.ascending !== false });
    return this;
  }

  limit(n) {
    this._limit = Number(n);
    return this;
  }

  range(from, to) {
    this._offset = Number(from);
    this._limit = Number(to) - Number(from) + 1;
    return this;
  }

  single() {
    this._single = 'single';
    return this;
  }

  maybeSingle() {
    this._single = 'maybeSingle';
    return this;
  }

  then(resolve, reject) {
    return this._execute().then(resolve, reject);
  }

  _buildWhere(filters = this._filters) {
    const clauses = [];
    const params = [];
    for (const f of filters) {
      if (f.type === 'cmp') {
        clauses.push(`${f.col} ${f.op} ?`);
        params.push(encodeVal(this._table, f.col, f.val));
      } else if (f.type === 'is') {
        if (f.val === null) clauses.push(`${f.col} IS NULL`);
        else if (f.val === true) clauses.push(`${f.col} = 1`);
        else if (f.val === false) clauses.push(`${f.col} = 0`);
        else { clauses.push(`${f.col} IS ?`); params.push(f.val); }
      } else if (f.type === 'not') {
        if (f.op === 'is' && f.val === null) clauses.push(`${f.col} IS NOT NULL`);
        else if (f.op === 'eq') { clauses.push(`${f.col} <> ?`); params.push(encodeVal(this._table, f.col, f.val)); }
        else throw new Error(`Unsupported .not(${f.col}, ${f.op}, ...)`);
      } else if (f.type === 'in') {
        if (!f.vals.length) {
          clauses.push('1=0');
        } else {
          clauses.push(`${f.col} IN (${f.vals.map(() => '?').join(', ')})`);
          for (const v of f.vals) params.push(encodeVal(this._table, f.col, v));
        }
      } else if (f.type === 'or') {
        clauses.push(parseOrExpr(f.expr, this._table, params));
      }
    }
    return {
      sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '',
      params,
    };
  }

  _buildOrderLimit() {
    let sql = '';
    if (this._orders.length) {
      sql += ' ORDER BY ' + this._orders.map((o) => `${o.col} ${o.asc ? 'ASC' : 'DESC'}`).join(', ');
    }
    if (this._limit != null) sql += ` LIMIT ${Math.max(0, Math.floor(this._limit))}`;
    if (this._offset != null) sql += ` OFFSET ${Math.max(0, Math.floor(this._offset))}`;
    return sql;
  }

  _finalizeRows(rows) {
    const decoded = (rows ?? []).map((r) => decodeRow(this._table, r));
    if (this._single === 'single') {
      if (decoded.length === 0) {
        return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
      }
      return { data: decoded[0], error: null };
    }
    if (this._single === 'maybeSingle') {
      return { data: decoded[0] ?? null, error: null };
    }
    return { data: decoded, error: null };
  }

  async _execute() {
    try {
      if (this._op === 'select') return await this._execSelect();
      if (this._op === 'insert' || this._op === 'upsert') return await this._execWrite();
      if (this._op === 'update') return await this._execUpdate();
      if (this._op === 'delete') return await this._execDelete();
      throw new Error(`Unknown operation: ${this._op}`);
    } catch (e) {
      return { data: null, error: { message: String(e?.message || e) }, count: null };
    }
  }

  async _execSelect() {
    const isCountHead = this._selectOpts?.count === 'exact' && this._selectOpts?.head === true;

    // Handle large .in(...) lists safely below D1's 100-bind-parameter cap
    const inIdx = this._filters.findIndex((f) => f.type === 'in' && f.vals.length > 70);
    if (inIdx >= 0 && !isCountHead && this._offset == null) {
      const target = this._filters[inIdx];
      const uniq = [...new Set(target.vals)];
      const otherFilters = this._filters.filter((_, i) => i !== inIdx);
      const chunks = [];
      for (let i = 0; i < uniq.length; i += 70) {
        const subFilters = [...otherFilters, { type: 'in', col: target.col, vals: uniq.slice(i, i + 70) }];
        const { sql: whereSql, params } = this._buildWhere(subFilters);
        const cols = parseCols(this._selectCols);
        const q = `SELECT ${cols} FROM ${this._table}${whereSql}${this._buildOrderLimit()}`;
        chunks.push(this._d1.prepare(q).bind(...params).all());
      }
      const resList = await Promise.all(chunks);
      let rows = resList.flatMap((r) => r.results ?? []);
      if (this._orders.length) {
        rows.sort((a, b) => {
          for (const o of this._orders) {
            if (a[o.col] === b[o.col]) continue;
            const cmp = a[o.col] < b[o.col] ? -1 : 1;
            return o.asc ? cmp : -cmp;
          }
          return 0;
        });
      }
      if (this._limit != null) rows = rows.slice(0, this._limit);
      return this._finalizeRows(rows);
    }

    const { sql: whereSql, params } = this._buildWhere();
    if (isCountHead) {
      const row = await this._d1.prepare(`SELECT COUNT(*) AS c FROM ${this._table}${whereSql}`).bind(...params).first();
      return { data: null, count: Number(row?.c ?? 0), error: null };
    }

    const cols = parseCols(this._selectCols);
    const sql = `SELECT ${cols} FROM ${this._table}${whereSql}${this._buildOrderLimit()}`;
    const res = await this._d1.prepare(sql).bind(...params).all();
    const out = this._finalizeRows(res.results ?? []);
    if (this._selectOpts?.count === 'exact') {
      const cnt = await this._d1.prepare(`SELECT COUNT(*) AS c FROM ${this._table}${whereSql}`).bind(...params).first();
      out.count = Number(cnt?.c ?? 0);
    }
    return out;
  }

  async _prepareWriteRows(rawRows) {
    const rows = rawRows.map((r) => ({ ...r }));

    if (this._table === 'users') {
      for (const r of rows) {
        if (!r.id) r.id = crypto.randomUUID();
        if (r.refresh_token === undefined) r.refresh_token = '';
      }
    }

    if (this._table === 'plays') {
      const aliases = await loadAliasMaps(this._d1);
      for (const r of rows) {
        if (r.artist !== undefined && r.artist_key === undefined) {
          r.artist_key = aliases.resolveArtist(r.artist);
        }
        if (r.track !== undefined && r.track_key === undefined) {
          r.track_key = aliases.resolveTrack(r.track, r.artist ?? '');
        }
        if (r.est_plays === undefined) r.est_plays = 1;
        if (r.est_ms === undefined) r.est_ms = 0;
      }
    }

    if (this._table === 'artist_genres') {
      // Reproduce artist_genres_shade trigger: assign shade = count(*) % 9 within family
      const existing = await this._d1.prepare('SELECT artist, family, shade FROM artist_genres').all();
      const byArtist = new Map((existing.results ?? []).map((r) => [r.artist, r]));
      const familyCounts = new Map();
      for (const r of existing.results ?? []) {
        familyCounts.set(r.family, (familyCounts.get(r.family) ?? 0) + 1);
      }
      for (const r of rows) {
        const family = r.family ?? 'other';
        r.family = family;
        const prev = byArtist.get(r.artist);
        if (r.shade == null) {
          if (prev && prev.family === family && prev.shade != null) {
            r.shade = prev.shade;
          } else {
            const cnt = familyCounts.get(family) ?? 0;
            r.shade = cnt % 9;
            familyCounts.set(family, cnt + 1);
            byArtist.set(r.artist, { artist: r.artist, family, shade: r.shade });
          }
        }
      }
    }

    return rows;
  }

  async _execWrite() {
    if (!this._payload || this._payload.length === 0) {
      return this._returning ? this._finalizeRows([]) : { data: null, error: null };
    }

    const rows = await this._prepareWriteRows(this._payload);
    const isUpsert = this._op === 'upsert';
    const ignoreDup = Boolean(this._upsertOpts?.ignoreDuplicates);
    const conflictCols = (
      this._upsertOpts?.onConflict
        ? String(this._upsertOpts.onConflict).split(',').map((s) => safeCol(s))
        : (PRIMARY_KEYS[this._table] ?? ['id'])
    );

    const returningClause = this._returning ? ` RETURNING ${parseCols(this._returning)}` : '';

    // Build per-row statements and execute via d1.batch() in chunks of 40
    // so each statement stays strictly under D1's 100-bind-parameter limit.
    const stmts = [];
    for (const r of rows) {
      const cols = Object.keys(r).filter((k) => r[k] !== undefined).map(safeCol);
      const vals = cols.map((c) => encodeVal(this._table, c, r[c]));
      const placeholders = cols.map(() => '?').join(', ');

      let sql;
      if (!isUpsert) {
        sql = `INSERT INTO ${this._table} (${cols.join(', ')}) VALUES (${placeholders})${returningClause}`;
      } else if (ignoreDup) {
        sql = `INSERT INTO ${this._table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictCols.join(', ')}) DO NOTHING${returningClause}`;
      } else {
        const updateCols = cols.filter((c) => !conflictCols.includes(c) && !(this._table === 'users' && c === 'id'));
        if (updateCols.length > 0) {
          const setClause = updateCols.map((c) => `${c} = excluded.${c}`).join(', ');
          sql = `INSERT INTO ${this._table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictCols.join(', ')}) DO UPDATE SET ${setClause}${returningClause}`;
        } else {
          sql = `INSERT INTO ${this._table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictCols.join(', ')}) DO NOTHING${returningClause}`;
        }
      }
      stmts.push(this._d1.prepare(sql).bind(...vals));
    }

    const collected = [];
    const BATCH = 40;
    for (let i = 0; i < stmts.length; i += BATCH) {
      const results = await this._d1.batch(stmts.slice(i, i + BATCH));
      if (this._returning) {
        for (const res of results) {
          if (res.results?.length) collected.push(...res.results);
        }
      }
    }

    if (this._returning) return this._finalizeRows(collected);
    return { data: null, error: null };
  }

  async _execUpdate() {
    const patch = { ...(this._payload || {}) };
    if (this._table === 'plays' && (patch.artist !== undefined || patch.track !== undefined)) {
      const aliases = await loadAliasMaps(this._d1);
      if (patch.artist !== undefined && patch.artist_key === undefined) {
        patch.artist_key = aliases.resolveArtist(patch.artist);
      }
      if (patch.track !== undefined && patch.artist !== undefined && patch.track_key === undefined) {
        patch.track_key = aliases.resolveTrack(patch.track, patch.artist);
      }
    }

    const cols = Object.keys(patch).filter((k) => patch[k] !== undefined).map(safeCol);
    if (!cols.length) return { data: null, error: null };

    const setParts = cols.map((c) => `${c} = ?`);
    const setParams = cols.map((c) => encodeVal(this._table, c, patch[c]));
    const { sql: whereSql, params: whereParams } = this._buildWhere();
    const returningClause = this._returning ? ` RETURNING ${parseCols(this._returning)}` : '';

    const sql = `UPDATE ${this._table} SET ${setParts.join(', ')}${whereSql}${returningClause}`;
    const res = await this._d1.prepare(sql).bind(...setParams, ...whereParams).all();
    if (this._returning) return this._finalizeRows(res.results ?? []);
    return { data: null, error: null };
  }

  async _execDelete() {
    const { sql: whereSql, params } = this._buildWhere();
    const returningClause = this._returning ? ` RETURNING ${parseCols(this._returning)}` : '';
    const sql = `DELETE FROM ${this._table}${whereSql}${returningClause}`;
    const res = await this._d1.prepare(sql).bind(...params).all();
    if (this._returning) return this._finalizeRows(res.results ?? []);
    return { data: null, error: null };
  }
}
