import { rowKey } from '@/lib/keys';
import { coverColor } from './Art';
import { artistLine } from './useCredits';
import { coverOf } from './useCovers';

/** 순위 줄을 기둥으로. value는 높이, text는 그 위에 적을 값 */
export const topItems = (rows, { mode, covers, value, text }) => rows.slice(0, 7).map((r) => ({
  key: rowKey(r), row: r, name: r.track ?? r.artist, sub: r.track ? artistLine(r) : null,
  value: Number(value(r)), text: text(r),
  color: coverColor(r.artist), img: coverOf(covers, mode, r), round: !r.track,
}));
