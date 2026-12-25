import { rowKey } from '@/lib/keys';
import { artistColor } from '@/lib/genre';
import { artistLine } from './useCredits';
import { coverOf } from './useCovers';

/** 순위 줄을 레코드판 고리로. value는 길이, text는 가운데에 적을 값 */
export const discItems = (rows, { mode, covers, value, text }) => rows.slice(0, 8).map((r) => ({
  key: rowKey(r), row: r, name: r.track ?? r.artist, sub: r.track ? artistLine(r) : null,
  value: Number(value(r)), text: text(r),
  color: `color-mix(in oklab, ${artistColor(r.artist)} 74%, #ece7dd)`, img: coverOf(covers, mode, r),
}));
