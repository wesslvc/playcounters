'use client';

import { useEffect, useMemo, useState } from 'react';
import { yearsFromCalendar } from '@/lib/calendar';
import Picker from './Picker';
import Season from './Season';

/**
 * The championship tab: one year's season, or every Grand Prix ever run
 * added into a career total. Always ranked on plays — a championship needs
 * one fixed ruler to mean anything across months — whatever the chart tab
 * happens to be sorted by.
 */
export default function Championship({ source, mode, estimate, calendar, version, onSelect, year: asked, onYear, onContext, onRadio }) {
  const [allTime, setAllTime] = useState(false);
  const years = useMemo(() => yearsFromCalendar(calendar ?? []), [calendar]);
  const [year, setYear] = useState(asked ?? null);

  // A year handed over from the chart wins once; otherwise the latest season
  // with anything in it, snapping back if a source switch made it vanish.
  useEffect(() => {
    if (asked != null) { setYear(asked); setAllTime(false); onYear?.(null); }
  }, [asked, onYear]);
  useEffect(() => {
    if (years.length && !years.some((y) => y.value === year)) setYear(years[0].value);
  }, [years, year]);
  // what's on screen, for the race radio: a season (all-time follows this one)
  useEffect(() => {
    onContext?.({ view: 'season', year: allTime ? null : year, ...(allTime ? { all: 1 } : {}), mode, label: allTime ? '역대 통산' : `${year} 시즌` });
  }, [year, allTime, mode, onContext]);

  return (
    <section className="view season-view">
      <div className="season-top">
        <div className="season-top-title">
          <p className="hero-k">챔피언십 · F1 포인트제</p>
          <h1 className="hero-t">{allTime ? '역대 통산' : year ? `${year} 시즌` : '시즌'}</h1>
        </div>
        <div className="season-top-side">
          <div className="picks">
            <button className="chip" aria-pressed={allTime} onClick={() => setAllTime(true)}>역대 통산</button>
            <Picker
              value={allTime ? null : year} label={year ? `${year}년` : '연도'}
              options={years} onChange={(v) => { setYear(v); setAllTime(false); }}
              disabled={!years.length}
            />
          </div>
          <p className="season-pts-rule">월간 TOP 10 점수 · 25 · 18 · 15 · 12 · 10 · 8 · 6 · 4 · 2 · 1</p>
        </div>
      </div>

      {allTime
        ? <Season mode={mode} source={source} estimate={estimate} allTime onSelect={onSelect} onRadio={onRadio} version={version} />
        : year != null
          ? <Season mode={mode} source={source} estimate={estimate} year={year} onSelect={onSelect} onRadio={onRadio} version={version} />
          : <div className="skeleton"><i /><i /><i /></div>}
    </section>
  );
}
