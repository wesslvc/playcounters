#!/usr/bin/env node
/**
 * Converts ../playcounters-db/tables/* (Supabase export) into chunked SQL files
 * under ./d1/seed/ ready for Cloudflare D1 (`wrangler d1 execute --file`).
 *
 * - Normalises all timestamps to canonical UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ)
 * - Computes plays.artist_key and plays.track_key via normArtist/normTrack + aliases
 * - Serialises JSON / Postgres-array columns as JSON strings
 * - Avoids explicit BEGIN/COMMIT (Cloudflare D1 remote forbids manual transactions)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normArtist, normTrack, normIso } from '../lib/norm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = process.env.PLAYCOUNTERS_DB_DIR
  ? path.resolve(process.env.PLAYCOUNTERS_DB_DIR)
  : path.resolve(ROOT, '..', 'playcounters-db', 'tables');
const OUT_DIR = path.join(ROOT, 'd1', 'seed');

function sqlLit(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function readJson(name) {
  const p = path.join(SRC_DIR, `${name}.json`);
  if (!fs.existsSync(p)) return [];
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** RFC 4180 CSV parser handling quoted fields, escaped "" quotes, and CRLF. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
    } else if (ch === '\r') {
      i += 1;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

class ChunkWriter {
  constructor(dir, maxBytes = 750_000) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.idx = 0;
    this.buf = '';
    this.files = [];
  }
  append(sql) {
    if (this.buf.length > 0 && this.buf.length + sql.length > this.maxBytes) {
      this.flush();
    }
    this.buf += sql;
  }
  flush() {
    if (!this.buf.length) return;
    this.idx += 1;
    const name = `${String(this.idx).padStart(3, '0')}.sql`;
    const file = path.join(this.dir, name);
    fs.writeFileSync(file, this.buf, 'utf8');
    this.files.push(name);
    this.buf = '';
  }
}

function writeBatch(writer, table, cols, rows, batchSize = 50, maxStmtBytes = 60_000) {
  if (!rows.length) return;
  const colList = cols.join(', ');
  const prefix = `INSERT OR REPLACE INTO ${table} (${colList}) VALUES\n`;
  let batch = [];
  let bytes = prefix.length;
  const flushBatch = () => {
    if (!batch.length) return;
    writer.append(`${prefix}${batch.join(',\n')};\n`);
    batch = [];
    bytes = prefix.length;
  };
  for (const r of rows) {
    const tup = `(${cols.map((c) => sqlLit(r[c])).join(', ')})`;
    const tupBytes = Buffer.byteLength(tup, 'utf8') + 2;
    if (batch.length > 0 && (batch.length >= batchSize || bytes + tupBytes > maxStmtBytes)) {
      flushBatch();
    }
    batch.push(tup);
    bytes += tupBytes;
  }
  flushBatch();
}

function main() {
  if (!fs.existsSync(SRC_DIR)) {
    console.error('Backup directory not found:', SRC_DIR);
    process.exit(1);
  }
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const writer = new ChunkWriter(OUT_DIR, 750_000);
  const counts = {};

  // 1. users (must be first for FK references)
  const users = readJson('users').map((u) => ({
    id: u.id,
    spotify_id: u.spotify_id,
    display_name: u.display_name ?? null,
    avatar_url: u.avatar_url ?? null,
    refresh_token: u.refresh_token ?? '',
    last_synced_at: normIso(u.last_synced_at),
    last_played_at: normIso(u.last_played_at),
    created_at: normIso(u.created_at) ?? new Date().toISOString(),
    lastfm_user: u.lastfm_user ?? null,
    listenbrainz_user: u.listenbrainz_user ?? null,
    listenbrainz_cursor: normIso(u.listenbrainz_cursor),
    apple_token: u.apple_token ?? null,
    apple_state: u.apple_state != null ? JSON.stringify(u.apple_state) : null,
    apple_error: u.apple_error ?? null,
  }));
  writeBatch(writer, 'users', [
    'id', 'spotify_id', 'display_name', 'avatar_url', 'refresh_token',
    'last_synced_at', 'last_played_at', 'created_at', 'lastfm_user',
    'listenbrainz_user', 'listenbrainz_cursor', 'apple_token', 'apple_state', 'apple_error',
  ], users, 20);
  counts.users = users.length;

  // 2. aliases (loaded early so we can resolve artist_key/track_key for plays)
  const artistAliases = readJson('artist_aliases');
  const artistAliasMap = new Map(artistAliases.map((a) => [a.alias_key, a.canonical_key]));
  writeBatch(writer, 'artist_aliases', ['alias_key', 'canonical_key'], artistAliases, 100);
  counts.artist_aliases = artistAliases.length;

  const trackAliases = readJson('track_aliases');
  const trackAliasMap = new Map(trackAliases.map((t) => [`${t.artist_key}\u0000${t.alias_key}`, t.canonical_key]));
  writeBatch(writer, 'track_aliases', ['artist_key', 'alias_key', 'canonical_key'], trackAliases, 100);
  counts.track_aliases = trackAliases.length;

  const resolveArtistKey = (artist) => {
    const k = normArtist(artist);
    return artistAliasMap.get(k) ?? k;
  };
  const resolveTrackKey = (track, artist) => {
    const ak = resolveArtistKey(artist);
    const tk = normTrack(track, artist);
    if (tk == null) return null;
    return trackAliasMap.get(`${ak}\u0000${tk}`) ?? tk;
  };

  // 3. plays.csv
  const csvPath = path.join(SRC_DIR, 'plays.csv');
  const csvRows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
  const header = csvRows[0];
  const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  const plays = [];
  for (let i = 1; i < csvRows.length; i++) {
    const r = csvRows[i];
    if (r.length < 7) continue;
    const artist = r[idx.artist] ?? '';
    const track = r[idx.track] ?? '';
    const albumRaw = r[idx.album];
    const trackMsRaw = r[idx.track_ms];
    plays.push({
      user_id: r[idx.user_id],
      played_at: normIso(r[idx.played_at]),
      track,
      artist,
      album: albumRaw === '' || albumRaw === undefined ? null : albumRaw,
      ms_played: r[idx.ms_played] === '' ? 0 : Number(r[idx.ms_played]),
      source: r[idx.source] || 'live',
      artist_key: resolveArtistKey(artist),
      track_key: resolveTrackKey(track, artist),
      est_plays: r[idx.est_plays] === '' ? 1 : Number(r[idx.est_plays]),
      est_ms: r[idx.est_ms] === '' ? 0 : Number(r[idx.est_ms]),
      track_ms: trackMsRaw === '' || trackMsRaw === undefined ? null : Number(trackMsRaw),
    });
  }
  writeBatch(writer, 'plays', [
    'user_id', 'played_at', 'track', 'artist', 'album',
    'ms_played', 'source', 'artist_key', 'track_key', 'est_plays', 'est_ms', 'track_ms',
  ], plays, 60);
  counts.plays = plays.length;

  // 4. covers
  const covers = readJson('covers').map((c) => ({
    kind: c.kind,
    artist: c.artist,
    name: c.name ?? '',
    image_url: c.image_url ?? null,
    fetched_at: normIso(c.fetched_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'covers', ['kind', 'artist', 'name', 'image_url', 'fetched_at'], covers, 80);
  counts.covers = covers.length;

  // 5. artist_genres
  const artistGenres = readJson('artist_genres').map((g) => ({
    artist: g.artist,
    genre: g.genre ?? null,
    family: g.family ?? 'other',
    shade: g.shade ?? null,
    fetched_at: normIso(g.fetched_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'artist_genres', ['artist', 'genre', 'family', 'shade', 'fetched_at'], artistGenres, 100);
  counts.artist_genres = artistGenres.length;

  // 6. yt_estimate & yt_anchor
  const ytEstimate = readJson('yt_estimate').map((y) => ({
    user_id: y.user_id,
    window_start: y.window_start,
    window_end: y.window_end,
    total_minutes: Number(y.total_minutes),
    avg_track_min: Number(y.avg_track_min ?? 2.85),
    created_at: normIso(y.created_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'yt_estimate', ['user_id', 'window_start', 'window_end', 'total_minutes', 'avg_track_min', 'created_at'], ytEstimate, 50);
  counts.yt_estimate = ytEstimate.length;

  const ytAnchor = readJson('yt_anchor').map((a) => ({
    user_id: a.user_id,
    window_start: a.window_start,
    window_end: a.window_end,
    artist_key: a.artist_key,
    track_key: a.track_key,
    plays: a.plays != null ? Number(a.plays) : null,
    minutes: a.minutes != null ? Number(a.minutes) : null,
    track_min: a.track_min != null ? Number(a.track_min) : null,
  }));
  writeBatch(writer, 'yt_anchor', ['user_id', 'window_start', 'window_end', 'artist_key', 'track_key', 'plays', 'minutes', 'track_min'], ytAnchor, 50);
  counts.yt_anchor = ytAnchor.length;

  // 7. track_credits & credit_exclusions
  const trackCredits = readJson('track_credits').map((c) => ({
    artist_key: c.artist_key,
    track_key: c.track_key,
    artists: JSON.stringify(c.artists ?? []),
    artist_keys: JSON.stringify(c.artist_keys ?? (c.artists ?? []).map(resolveArtistKey)),
    source: c.source,
    updated_at: normIso(c.updated_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'track_credits', ['artist_key', 'track_key', 'artists', 'artist_keys', 'source', 'updated_at'], trackCredits, 80);
  counts.track_credits = trackCredits.length;

  const creditExclusions = readJson('credit_exclusions');
  writeBatch(writer, 'credit_exclusions', ['artist_key', 'pattern'], creditExclusions, 50);
  counts.credit_exclusions = creditExclusions.length;

  // 8. radio_notes, track_features, app_tokens, previews
  const radioNotes = readJson('radio_notes').map((n) => ({
    key: n.key,
    body: JSON.stringify(n.body ?? {}),
    created_at: normIso(n.created_at) ?? new Date().toISOString(),
  }));
  const smallRadio = [];
  const largeRadio = [];
  for (const r of radioNotes) {
    if (Buffer.byteLength(r.body, 'utf8') > 45_000) largeRadio.push(r);
    else smallRadio.push(r);
  }
  writeBatch(writer, 'radio_notes', ['key', 'body', 'created_at'], smallRadio, 10);
  for (const r of largeRadio) {
    const CHUNK = 40_000;
    const first = r.body.slice(0, CHUNK);
    writer.append(
      `INSERT OR REPLACE INTO radio_notes (key, body, created_at) VALUES (${sqlLit(r.key)}, ${sqlLit(first)}, ${sqlLit(r.created_at)});\n`,
    );
    for (let pos = CHUNK; pos < r.body.length; pos += CHUNK) {
      writer.append(
        `UPDATE radio_notes SET body = body || ${sqlLit(r.body.slice(pos, pos + CHUNK))} WHERE key = ${sqlLit(r.key)};\n`,
      );
    }
  }
  counts.radio_notes = radioNotes.length;

  const trackFeatures = readJson('track_features').map((f) => ({
    key: f.key,
    tempo: f.tempo ?? null,
    energy: f.energy ?? null,
    danceability: f.danceability ?? null,
    valence: f.valence ?? null,
    acousticness: f.acousticness ?? null,
    instrumentalness: f.instrumentalness ?? null,
    loudness: f.loudness ?? null,
    musical_key: f.musical_key ?? null,
    mode: f.mode ?? null,
    via: f.via,
    fetched_at: normIso(f.fetched_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'track_features', [
    'key', 'tempo', 'energy', 'danceability', 'valence', 'acousticness',
    'instrumentalness', 'loudness', 'musical_key', 'mode', 'via', 'fetched_at',
  ], trackFeatures, 60);
  counts.track_features = trackFeatures.length;

  const appTokens = readJson('app_tokens').map((t) => ({
    key: t.key,
    value: t.value,
    expires_at: normIso(t.expires_at),
    updated_at: normIso(t.updated_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'app_tokens', ['key', 'value', 'expires_at', 'updated_at'], appTokens, 10);
  counts.app_tokens = appTokens.length;

  const previews = readJson('previews').map((p) => ({
    key: p.key,
    url: p.url ?? null,
    artist: p.artist ?? null,
    track: p.track ?? null,
    genres: p.genres != null ? JSON.stringify(p.genres) : null,
    fetched_at: normIso(p.fetched_at) ?? new Date().toISOString(),
  }));
  writeBatch(writer, 'previews', ['key', 'url', 'artist', 'track', 'genres', 'fetched_at'], previews, 50);
  counts.previews = previews.length;

  writer.flush();

  console.log(`Generated ${writer.files.length} SQL seed chunks in ${OUT_DIR}`);
  console.log('Row counts:', JSON.stringify(counts, null, 2));
}

main();
