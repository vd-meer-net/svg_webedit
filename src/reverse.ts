import type { Cmd } from './model.js';
import { resolve, round, type Pt } from './path.js';
import { subpath } from './transform.js';

/**
 * Keert de tekenrichting om van ieder aansluitend stuk waarin een gekozen commando ligt. Altijd het hele
 * stuk: een deel omkeren zou het pad onderbreken en daarmee ook de vulling veranderen.
 * `reversed` bevat de nieuwe plaatsen van de omgekeerde stukken.
 */
export function reverse(cmds: Cmd[], chosen: ReadonlySet<number>): { cmds: Cmd[]; reversed: Set<number> } {
  const segs = resolve(cmds);
  const out: Cmd[] = [];
  const reversed = new Set<number>();
  const xy = (...points: Pt[]): number[] => points.flatMap((p) => [round(p.x, 4), round(p.y, 4)]);

  /** Segment i van eind naar begin. */
  const backwards = (i: number): Cmd => {
    const { type, v } = cmds[i];
    const { start, c1, c2 } = segs[i];
    // Spiegelen werkt twee kanten op: sloot het volgende segment vloeiend aan, dan nu dit segment.
    const next = cmds[i + 1]?.type;
    switch (type) {
      case 'H':
        return { type, v: [start.x] };
      case 'V':
        return { type, v: [start.y] };
      case 'C':
      case 'S':
        return next === 'S' ? { type: 'S', v: xy(c1!, start) } : { type: 'C', v: xy(c2!, c1!, start) };
      case 'Q':
      case 'T':
        return next === 'T' ? { type: 'T', v: xy(start) } : { type: 'Q', v: xy(c1!, start) };
      case 'A':
        return { type, v: [...v.slice(0, 4), 1 - v[4], start.x, start.y] };
      default:
        return { type: 'L', v: [start.x, start.y] };
    }
  };

  for (let at = 0; at < cmds.length; ) {
    const piece = subpath(cmds, at);
    at += piece.length;
    const drawn = piece.filter((i) => !'MZ'.includes(cmds[i].type));
    if (!drawn.length || !piece.some((i) => chosen.has(i))) {
      out.push(...piece.map((i) => cmds[i]));
      continue;
    }
    const from = out.length;
    const last = segs[drawn.at(-1)!].end;
    const back = drawn.map(backwards).reverse();
    if (cmds[piece.at(-1)!].type === 'Z') {
      // Het beginpunt blijft gelijk, ook voor een volgend stuk zonder eigen M.
      const { start } = segs[drawn[0]];
      if (cmds[piece[0]].type === 'M') out.push(cmds[piece[0]]);
      if (last.x !== start.x || last.y !== start.y) {
        // De sluitlijn van Z komt nu vooraan; was het eerste segment recht, dan tekent Z dat voortaan.
        out.push({ type: 'L', v: [last.x, last.y] });
        if ('LHV'.includes(cmds[drawn[0]].type)) back.pop();
      }
      out.push(...back, { type: 'Z', v: [] });
    } else {
      out.push({ type: 'M', v: [last.x, last.y] }, ...back);
    }
    for (let i = from; i < out.length; i++) reversed.add(i);
  }
  return { cmds: out, reversed };
}
