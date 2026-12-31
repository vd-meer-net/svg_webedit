import type { Cmd } from './model.js';
import { resolve, round, type Pt } from './path.js';

/**
 * Maakt van de gekozen commando's een zelfstandig pad dat precies dezelfde segmenten tekent.
 * Waar het pad onderbroken wordt, komt een M; een M zonder segmenten erachter vervalt.
 */
export function extract(cmds: Cmd[], chosen: ReadonlySet<number>): Cmd[] {
  const segs = resolve(cmds);
  const out: Cmd[] = [];
  const same = (a: Pt, b: Pt): boolean => a.x === b.x && a.y === b.y;
  const xy = (...points: Pt[]): number[] => points.flatMap((p) => [round(p.x, 4), round(p.y, 4)]);
  let sub: Pt = { x: 0, y: 0 };
  cmds.forEach((cmd, i) => {
    if (!chosen.has(i)) return;
    const next = cmds[i + 1]?.type;
    if (cmd.type === 'M') {
      if (!next || next === 'M') out.push(cmd); // stond al los in het oorspronkelijke pad
      return;
    }
    const { start, end, c1, c2 } = segs[i];
    const prev = cmds[i - 1].type;
    const joined = prev !== 'M' && chosen.has(i - 1);
    if (!joined) {
      out.push({ type: 'M', v: [start.x, start.y] });
      sub = start;
    }
    if (cmd.type === 'Z' && !same(sub, end)) {
      // Z zou nu naar het begin van dit losse stuk sluiten in plaats van naar het oude beginpunt.
      out.push({ type: 'L', v: [end.x, end.y] });
    } else if (!joined && cmd.type === 'S' && (prev === 'C' || prev === 'S')) {
      out.push({ type: 'C', v: xy(c1!, c2!, end) });
    } else if (!joined && cmd.type === 'T' && (prev === 'Q' || prev === 'T')) {
      out.push({ type: 'Q', v: xy(c1!, end) });
    } else {
      out.push(cmd);
    }
  });
  return out;
}
