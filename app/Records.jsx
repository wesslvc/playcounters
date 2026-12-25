'use client';

import { useEffect, useMemo, useState } from 'react';
import { AWARD_GROUPS, gpRecords, formatValue } from '@/lib/awards';
import { artistLine, useCredits } from './useCredits';
import { useCovers, coverOf } from './useCovers';
import { loadCareer, loadRecords } from './data';
import { Cover, Stat, Seg, dayLabel } from './ui';
import Stories, { useStoryView, SK, SH, SSub } from './Stories';
import { ListenCalendar, ListenClock } from './Patterns';

const ym = (d) => {
  const [y, m] = String(d).split('-');
  return `${y}년 ${Number(m)}월`;
};

/** When a record was set: a day, a span of days, or a span of months. */
function when(def, h) {
  if (!h.from || h.to === null) return null;
  if (def.month) {
    const a = ym(h.from);
    const b = h.to ? ym(h.to) : a;
    return a === b ? a : `${a} – ${b}`;
  }
  if (!h.to || h.from === h.to) return dayLabel(h.from);
  return `${dayLabel(h.from)} – ${dayLabel(h.to)}`;
}

/** "2026.1.3 20:21" — the same, short enough for a list row. */
const reachedShort = (at) => {
  if (!at) return null;
  const [y, m, d] = String(at).slice(0, 10).split('-');
  return `${y}.${Number(m)}.${Number(d)} ${String(at).slice(11, 16)}`;
};

const target = (h) => ({ artist: h.artist, track: h.track ?? null, artist_key: h.artist_key, track_key: h.track_key ?? null });

const SHARE_SHOWN = 8;

/**
 * What an artist's plays were, song by song: one bar split by
 * the biggest songs, then each song with its share. Fetched when opened.
 */
function SongShare({ artistKey, source, estimate }) {
  const [songs, setSongs] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    const qs = new URLSearchParams({ artist_key: artistKey, source });
    if (estimate) qs.set('estimate', '1');
    fetch(`/api/club/songs?${qs}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((j) => { if (j.error) throw new Error(j.error); setSongs(j.songs); })
      .catch((e) => { if (e.name !== 'AbortError') setSongs({ error: e.message }); });
    return () => ctl.abort();
  }, [artistKey, source, estimate]);

  if (!songs) return <div className="share"><div className="skeleton"><i /></div></div>;
  if (songs.error) return <p className="err">{songs.error}</p>;
  const top = songs.slice(0, 5);
  const restPct = Math.max(0, 100 - top.reduce((s, x) => s + x.pct, 0));
  const max = songs[0]?.pct || 1;
  const shown = all ? songs : songs.slice(0, SHARE_SHOWN);
  return (
    <div className="share">
      <div className="share-bar" aria-hidden="true">
        {top.map((s, i) => <i key={i} style={{ width: `${s.pct}%` }} data-i={i} />)}
        {restPct > 0 && <i style={{ width: `${restPct}%` }} data-i="rest" />}
      </div>
      <ol className="share-list">
        {shown.map((s, i) => (
          <li key={i}>
            <span className="share-dot" data-i={i < 5 ? i : 'rest'} />
            <span className="share-nm">{s.track}</span>
            <span className="share-meter"><i style={{ width: `${(s.pct / max) * 100}%` }} /></span>
            <b>{s.pct}%</b>
            <small>{s.plays.toLocaleString()}회</small>
          </li>
        ))}
      </ol>
      {songs.length > shown.length && (
        <button className="linkish share-more" onClick={() => setAll(true)}>나머지 {songs.length - shown.length}곡</button>
      )}
    </div>
  );
}

/**
 * One category: the holder up front, the next two under it. A 1000 Club card
 * lists everyone who got there, each with their picture and the minute they
 * entered.
 */
function Award({ def, list, covers, onSelect, club, source, estimate }) {
  const [first, ...rest] = list ?? [];
  const mode = (h) => (h.track ? 'tracks' : 'artists');
  // A split record's figure opens the holder's breakdown instead of the sheet.
  const [open, setOpen] = useState(null);
  // a long list (a club's every member) shows five until asked for the rest
  const [all, setAll] = useState(false);
  const FIRST = 4;
  const shownRest = all ? rest : rest.slice(0, FIRST);
  const toggle = (h) => setOpen((k) => (k === h.artist_key ? null : h.artist_key));
  const splitV = (h, className) => {
    const v = formatValue(def, h.value);
    return (
      <button className={`${className} split-v`} aria-expanded={open === h.artist_key} onClick={() => toggle(h)}>
        {v.v}<small>{v.unit}</small><span className="split-caret" aria-hidden="true" />
      </button>
    );
  };
  const share = (h) => open === h.artist_key
    && <SongShare artistKey={h.artist_key} source={source} estimate={estimate} />;
  return (
    <article className={`award${club ? ' club' : ''}`} data-key={def.key}>
      <header>
        <h3>{def.title}{def.tag && <span className="award-tag">{def.tag}</span>}</h3>
        {def.note && <p>{def.note}</p>}
      </header>
      {first ? (
        <>
          <div className={def.split ? 'award-split' : undefined}>
            <button className="award-holder" onClick={() => onSelect(target(first))}>
              <Cover src={coverOf(covers[mode(first)], mode(first), first)} of={first} size={60} round={!first.track} />
              <span className="award-nm">
                <b>{first.track ?? first.artist}</b>
                {first.track && <span>{artistLine(first)}</span>}
              </span>
              {!def.split && (
                <span className="award-v">
                  {formatValue(def, first.value).v}<small>{formatValue(def, first.value).unit}</small>
                </span>
              )}
            </button>
            {def.split && splitV(first, 'award-v')}
          </div>
          {share(first)}
          {!club && <p className="award-when">{when(def, first)}</p>}
          {rest.length > 0 && (
            <ol className="award-rest">
              {shownRest.map((h, i) => (
                <li key={i} className={def.split ? 'rest-split' : undefined}>
                  <button onClick={() => onSelect(target(h))}>
                    <span className="award-place">{i + 2}</span>
                    {club && <Cover src={coverOf(covers.artists, 'artists', h)} of={h} size={34} round />}
                    <span className="award-rest-nm">
                      {h.track ?? h.artist}{h.track && <em> · {artistLine(h)}</em>}
                    </span>
                    {!def.split && (
                      <span className="award-rest-v">{formatValue(def, h.value).v}{formatValue(def, h.value).unit}</span>
                    )}
                  </button>
                  {def.split && splitV(h, 'award-rest-v')}
                  {share(h)}
                </li>
              ))}
            </ol>
          )}
          {rest.length > shownRest.length && (
            <button className="linkish award-more" onClick={() => setAll(true)}>
              나머지 {rest.length - shownRest.length}{first.track ? '곡' : '팀'} 펼치기
            </button>
          )}
        </>
      ) : (
        <p className="award-none">아직 해당하는 기록이 없습니다.</p>
      )}
    </article>
  );
}

/**
 * A club in the app's own plain vocabulary: its newest member in the card a
 * Replay quarter uses for its song, then every member in the order they got
 * in, as rows of the ranking list.
 */
function Club({ mode, members, covers, onSelect, kicker, when, sub, short, lead, fresh }) {
  const latest = members[members.length - 1];
  const name = (h) => (mode === 'tracks' ? h.track : h.artist);
  const pic = (h) => coverOf(covers[mode], mode, h);
  const round = mode === 'artists';
  return (
    <div className="club">
      <button className="replay-no1 club-lead spot" onClick={() => onSelect(target(latest))}>
        {pic(latest) && <span className="spot-bg" aria-hidden="true" style={{ backgroundImage: `url(${pic(latest)})` }} />}
        <Cover src={pic(latest)} of={latest} size={168} round={round} />
        <span>
          <em>{kicker}</em>
          <b>{name(latest)}</b>
          {mode === 'tracks' && <span>{artistLine(latest)}</span>}
          <span className="club-when">{when(latest)}</span>
          <i>{members.length}번째 · {lead(latest)}</i>
        </span>
      </button>
      <ol className="ranks club-ranks">
        {members.map((h, i) => (
          <li key={`${h.artist_key}\u0000${h.track_key ?? ''}`}>
            <button className="row" onClick={() => onSelect(target(h))}>
              <span className="rk">{i + 1}</span>
              <Cover src={pic(h)} of={h} size={44} round={round} />
              <span className="nm">
                <b>{name(h)}</b>
                <span>{sub(h)}</span>
              </span>
              <span className="val">
                {short(h)}
                {fresh?.(h) && <span className="delta new">NEW</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

const shortDay = (d) => {
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  return `${y}.${Number(m)}.${Number(dd)}`;
};

/** The 1000 Club: every artist past a thousand plays, by when they got there. */
function ClubBanner({ def, list, covers, onSelect }) {
  if (!list?.length) return null;
  const members = [...list].sort((a, b) => String(a.reached_at).localeCompare(String(b.reached_at)));
  const took = (h) => { const v = formatValue(def, h.value); return `${v.v}${v.unit} 만에`; };
  return (
    <Club mode="artists" members={members} covers={covers} onSelect={onSelect}
          kicker="최근 1000회 달성"
          when={(h) => `${dayLabel(h.reached_at)} ${String(h.reached_at).slice(11, 16)}`}
          lead={(h) => `${took(h)}${h.plays != null ? ` · 총 ${Number(h.plays).toLocaleString()}회` : ''}`}
          sub={took}
          short={(h) => reachedShort(h.reached_at)} />
  );
}

/** The 100 Club: every song past a hundred plays, by the day it got there. */
function ClubRoster({ def, list, covers, onSelect }) {
  if (!list?.length) return <p className="award-none">아직 100회를 넘긴 곡이 없습니다.</p>;
  // the same day goes by who got there faster
  const members = [...list].sort((a, b) => String(a.to).localeCompare(String(b.to)) || a.value - b.value);
  const took = (h) => { const v = formatValue(def, h.value); return `${v.v}${v.unit} 만에`; };
  return (
    <Club mode="tracks" members={members} covers={covers} onSelect={onSelect}
          kicker="최근 100회 달성"
          when={(h) => dayLabel(h.to)}
          lead={took}
          sub={(h) => `${artistLine(h)} · ${took(h)}`}
          short={(h) => shortDay(h.to)}
          fresh={(h) => Date.now() - new Date(String(h.to).slice(0, 10)).getTime() < 30 * 864e5} />
  );
}

/** The record book as story cards: a chapter per group, a card per record. */
function AwardStories({ records, covers, onSelect, onClose }) {
  const me = records.me ?? {};
  const mode = (h) => (h.track ? 'tracks' : 'artists');
  const pic = (h) => coverOf(covers[mode(h)], mode(h), h);
  const n = (v) => Number(v).toLocaleString();
  const name = (h) => h.track ?? h.artist;
  const val = (def, h) => { const v = formatValue(def, h.value); return <>{v.v}<small>{v.unit}</small></>; };
  const rows = (list, def, from) => (
    <ol className="st-list">
      {list.map((h, i) => (
        <li key={`${h.artist_key}\u0000${h.track_key ?? ''}`}>
          <button onClick={() => onSelect(target(h))}>
            <span className="st-rk">{from + i}</span>
            <Cover src={pic(h)} of={h} size={48} round={!h.track} />
            <span><b>{name(h)}</b>{h.track && <em>{artistLine(h)}</em>}</span>
            <span className="st-v">{def ? <>{formatValue(def, h.value).v}{formatValue(def, h.value).unit}</> : null}</span>
          </button>
        </li>
      ))}
    </ol>
  );
  const club = (def, list, kind) => {
    const members = kind === 'artists'
      ? [...list].sort((a, b) => String(a.reached_at).localeCompare(String(b.reached_at)))
      : [...list].sort((a, b) => String(a.to).localeCompare(String(b.to)) || a.value - b.value);
    const latest = members[members.length - 1];
    const took = (h) => { const v = formatValue(def, h.value); return `${v.v}${v.unit} 만에`; };
    const at = (h) => (kind === 'artists' ? `${dayLabel(h.reached_at)} ${String(h.reached_at).slice(11, 16)}` : dayLabel(h.to));
    return (
      <>
        <SK>{kind === 'artists' ? '최근 1000회 달성' : '최근 100회 달성'}</SK>
        <SH small>{kind === 'artists' ? '1000 Club' : '100 Club'} · {members.length}{kind === 'artists' ? '팀' : '곡'}</SH>
        <button className="st-hero-cover" style={{ width: '50%', margin: '14px 0 16px' }} onClick={() => onSelect(target(latest))}>
          <Cover src={pic(latest)} of={latest} size={220} round={kind === 'artists'} />
        </button>
        <p className="st-title">{name(latest)}</p>
        <p className="st-meta">{latest.track ? `${artistLine(latest)} · ` : ''}{at(latest)} · {took(latest)}</p>
        <div className="st-end">
          {members.length > 1 && <p className="st-note">그 전에 들어온 {kind === 'artists' ? '가수' : '곡'}</p>}
          {members.length > 1 && (
            <ol className="st-list" style={{ marginTop: 6 }}>
              {members.slice(-4, -1).reverse().map((h, i) => (
                <li key={i}>
                  <button onClick={() => onSelect(target(h))}>
                    <span className="st-rk">{members.length - 1 - i}</span>
                    <Cover src={pic(h)} of={h} size={44} round={kind === 'artists'} />
                    <span><b>{name(h)}</b><em>{took(h)}</em></span>
                    <span className="st-v">{kind === 'artists' ? shortDay(h.reached_at) : shortDay(h.to)}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </>
    );
  };

  // a holder's song: the song itself, or my most played by that artist
  const songOf = (h) => {
    if (!h) return undefined;
    return h.track ? { artist: h.artist, track: h.track } : { artist: h.artist, artist_key: h.artist_key };
  };
  const slides = [{
    key: 'me', chapter: '요약', node: (
      <>
        <SK>{me.first_day ? `${dayLabel(me.first_day)}부터` : 'Awards'}</SK>
        <SH>Awards</SH>
        <SSub>지금까지의 기록들</SSub>
        <div className="st-fill">
          <p className={n(me.plays ?? 0).length > 5 ? 'st-giant long' : 'st-giant'}>{n(me.plays ?? 0)}<small>회</small></p>
          <SSub>{n(me.tracks ?? 0)}곡을 들었어요</SSub>
        </div>
        <div className="st-stats">
          <div><b>{me.listening_streak ? `${me.listening_streak.value}일` : '—'}</b><span>최장 연속 청취{me.listening_streak ? ` · ${shortDay(me.listening_streak.to)}까지` : ''}</span></div>
          <div><b>{me.busiest_day ? `${me.busiest_day.value}회` : '—'}</b><span>하루 최다{me.busiest_day ? ` · ${shortDay(me.busiest_day.from)}` : ''}</span></div>
        </div>
      </>
    ),
  }];
  for (const g of AWARD_GROUPS) {
    for (const def of g.items) {
      const list = records[def.key];
      if (!Array.isArray(list) || !list.length) continue;
      if (def.banner || def.roster) {
        slides.push({ key: def.key, chapter: g.title, bg: null, node: club(def, list, def.banner ? 'artists' : 'tracks') });
        const last = def.banner
          ? [...list].sort((a, b) => String(a.reached_at).localeCompare(String(b.reached_at))).at(-1)
          : [...list].sort((a, b) => String(a.to).localeCompare(String(b.to))).at(-1);
        slides[slides.length - 1].bg = pic(last);
        slides[slides.length - 1].song = songOf(last);
        continue;
      }
      const [first, ...rest] = list;
      const w = when(def, first);
      const isArtist = !first.track;
      slides.push({
        key: def.key, chapter: g.title, exact: true, bg: pic(first), photo: isArtist ? pic(first) : undefined, song: songOf(first), node: (
          <>
            <SK>{g.title} · {g.sub}</SK>
            <SH small>{def.title}{def.tag && <span className="st-pill">{def.tag}</span>}</SH>
            <SSub>{def.note}</SSub>
            <div className={isArtist ? 'st-fill st-fill-end' : 'st-fill'}>
              {!isArtist && (
                <button className="st-hero-cover" style={{ width: '50%', margin: '10px 0 14px' }} onClick={() => onSelect(target(first))}>
                  <Cover src={pic(first)} of={first} size={200} />
                </button>
              )}
              <p className="st-big-v">{val(def, first)}</p>
              <p className="st-title" style={{ marginTop: 10 }}>{name(first)}</p>
              <p className="st-meta">{first.track ? artistLine(first) : ''}{first.track && w ? ' · ' : ''}{w ?? ''}</p>
            </div>
            {rest.length > 0 && (
              <div className="st-end">
                {rows(rest.slice(0, 2), def, 2)}
                {rest.length > 2 && <p className="st-note">외 {rest.length - 2}{first.track ? '곡' : '팀'}</p>}
              </div>
            )}
          </>
        ),
      });
    }
  }
  slides[0].keep = true;
  return <Stories slides={slides} label="Awards" onClose={onClose} />;
}

/**
 * The record book: every category's holder and the two behind them —
 * dominance (who owned the days, weeks and months), velocity (how fast a
 * song got to fifty or a hundred), endurance, the Grand Prix, and artists.
 * The listening records come from one query over all of history; the Grand
 * Prix ones from the all-time championship.
 */
export default function Records({ source, estimate, version, calendar, onSelect, onContext }) {
  // one group at a time, the 1000 Club first, rather than one long scroll
  const [picked, setGroup] = useState(null);
  const [view, setView] = useStoryView('awards', 'list');
  useEffect(() => { onContext?.({ view: 'records', label: 'Awards' }); }, [onContext]);
  const [plays, setPlays] = useState(null);
  const [career, setCareer] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    setPlays(null);
    setError(null);
    loadRecords(source, estimate).then((j) => live && setPlays(j.records)).catch((e) => live && setError(e.message));
    loadCareer(source, estimate).then((j) => live && setCareer(j)).catch(() => live && setCareer({}));
    return () => { live = false; };
  }, [source, estimate, version]);

  const records = useMemo(() => (plays ? { ...plays, ...gpRecords(career) } : null), [plays, career]);
  const holders = useMemo(() => (records
    ? Object.entries(records).filter(([k]) => k !== 'me').flatMap(([, l]) => (Array.isArray(l) ? l : []))
    : null), [records]);
  const songs = useMemo(() => holders?.filter((h) => h.track) ?? null, [holders]);
  const singers = useMemo(() => holders?.filter((h) => !h.track) ?? null, [holders]);
  const covers = { tracks: useCovers('tracks', songs), artists: useCovers('artists', singers) };
  useCredits(holders);

  if (error) return <p className="err">{error}</p>;
  if (!records) return <div className="skeleton tall"><i /><i /><i /><i /></div>;
  const me = records.me ?? {};

  if (view === 'story') {
    return (
      <section className="view records">
        <AwardStories records={records} covers={covers} onSelect={onSelect} onClose={() => setView('list')} />
      </section>
    );
  }

  // 아무것도 고르지 않았으면 기록이 있는 첫 부문을 연다
  const has = (def) => records[def.key]?.length > 0;
  const group = picked ?? (AWARD_GROUPS.find((g) => g.items.some(has)) ?? AWARD_GROUPS[0]).key;
  const activeGroup = AWARD_GROUPS.find((g) => g.key === group);
  const none = (activeGroup?.items ?? []).filter((def) => !has(def));

  return (
    <section className="view records">
      <div className="awards-hero">
        <div className="awards-hero-top">
          <div>
            <p className="awards-eyebrow">{me.first_day ? `${dayLabel(me.first_day)}부터 지금까지` : 'HALL OF FAME'}</p>
            <h1 className="awards-title">Awards</h1>
            <p className="awards-sub">깨지지 않은 나만의 명예의 전당과 부문별 최고 기록</p>
          </div>
          <button className="story-launch-btn on-dark" onClick={() => setView('story')}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3l9 5-9 5z" fill="currentColor" /></svg>
            스토리 카드로 보기
          </button>
        </div>
        <div className="stats on-dark">
          <Stat value={Number(me.plays ?? 0).toLocaleString()} label="총 재생" />
          <Stat value={Number(me.tracks ?? 0).toLocaleString()} label="들은 곡" />
          <Stat value={me.listening_streak ? `${me.listening_streak.value}일` : '—'} label="최장 연속 청취"
                sub={me.listening_streak ? `${dayLabel(me.listening_streak.to)}까지` : null} />
          <Stat value={me.busiest_day ? `${me.busiest_day.value}회` : '—'} label="하루 최다"
                sub={me.busiest_day ? dayLabel(me.busiest_day.from) : null} />
        </div>
      </div>

      <nav className="jump awards-jump" aria-label="부문">
        {AWARD_GROUPS.map((g) => (
          <button key={g.key} className="chip" aria-pressed={group === g.key} onClick={() => setGroup(g.key)}>
            {g.title}{g.items.some(has) && <small>{g.items.filter(has).length}</small>}
          </button>
        ))}
        <button className="chip" aria-pressed={group === 'patterns'} onClick={() => setGroup('patterns')}>
          청취 패턴
        </button>
      </nav>

      {group === 'patterns' ? (
        <div className="patterns-grid">
          <ListenCalendar calendar={calendar} source={source} estimate={estimate} onSelect={onSelect} />
          <ListenClock source={source} estimate={estimate} onSelect={onSelect} />
        </div>
      ) : activeGroup && (
        <div key={activeGroup.key} className="award-group">
          {activeGroup.sub && <p className="award-group-sub">{activeGroup.sub}</p>}
          {activeGroup.items.filter((def) => def.banner).map((def) => (
            <ClubBanner key={def.key} def={def} list={records[def.key]} covers={covers} onSelect={onSelect} />
          ))}
          {activeGroup.items.filter((def) => def.roster && has(def)).map((def) => (
            <ClubRoster key={def.key} def={def} list={records[def.key]} covers={covers} onSelect={onSelect} />
          ))}
          <div className="awards">
            {activeGroup.items.filter((def) => !def.banner && !def.roster && has(def)).map((def) => (
              <Award key={def.key} def={def} list={records[def.key]} covers={covers} onSelect={onSelect}
                     club={activeGroup.key === 'club'} source={source} estimate={estimate} />
            ))}
          </div>
          {none.length > 0 && (
            <div className="award-wait">
              <b>아직 주인이 없는 기록</b>
              <ul>{none.map((def) => <li key={def.key}><span>{def.title}{def.tag ? ` ${def.tag}` : ''}</span><small>{def.note}</small></li>)}</ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
