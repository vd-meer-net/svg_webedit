import type { Cmd } from './model.js';
import { resolve, round, type Pt } from './path.js';

/** Affiene afbeelding, met dezelfde volgorde als matrix(a b c d e f) in SVG. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export const apply = ([a, b, c, d, e, f]: Matrix, p: Pt): Pt => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });

/** Eerst q, daarna m; zoals een transform op een element binnen een groep met transform m. */
export const multiply = (m: Matrix, q: Matrix): Matrix => [
  m[0] * q[0] + m[2] * q[1], m[1] * q[0] + m[3] * q[1],
  m[0] * q[2] + m[2] * q[3], m[1] * q[2] + m[3] * q[3],
  m[0] * q[4] + m[2] * q[5] + m[4], m[1] * q[4] + m[3] * q[5] + m[5],
];

export const determinant = ([a, b, c, d]: Matrix): number => a * d - b * c;

export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

export const scaling = (sx: number, sy: number, around: Pt): Matrix =>
  [sx, 0, 0, sy, around.x * (1 - sx), around.y * (1 - sy)];

export function rotation(degrees: number, around: Pt): Matrix {
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [cos, sin, -sin, cos, around.x - cos * around.x + sin * around.y, around.y - sin * around.x - cos * around.y];
}

/** Het subpad waar commando i in ligt: van M (of vlak na een Z) tot de volgende M of tot en met Z. */
export function subpath(cmds: Cmd[], i: number): number[] {
  let from = i;
  let to = i;
  while (from > 0 && cmds[from].type !== 'M' && cmds[from - 1].type !== 'Z') from--;
  while (to < cmds.length - 1 && cmds[to].type !== 'Z' && cmds[to + 1].type !== 'M') to++;
  return Array.from({ length: to - from + 1 }, (_, k) => from + k);
}

/** Stralen en rotatie van een ellips na de afbeelding. */
function transformRadii([a, b, c, d]: Matrix, rx: number, ry: number, degrees: number): [number, number, number] {
  const phi = (degrees * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  // Beelden van de twee halve assen; de nieuwe assen volgen uit de eigenwaarden van hun som van kwadraten.
  const ux = (a * cos + c * sin) * rx;
  const uy = (b * cos + d * sin) * rx;
  const vx = (c * cos - a * sin) * ry;
  const vy = (d * cos - b * sin) * ry;
  const p = ux * ux + vx * vx;
  const q = ux * uy + vx * vy;
  const r = uy * uy + vy * vy;
  const spread = Math.hypot((p - r) / 2, q);
  const long = Math.sqrt((p + r) / 2 + spread);
  const short = long && Math.abs(ux * vy - uy * vx) / long;
  // Kies de schrijfwijze waarvan de rotatie het dichtst bij de meegedraaide oude x-as ligt.
  const expected = Math.atan2(uy, ux);
  if (long - short < 1e-9 * long) return [long, short, wrap((expected * 180) / Math.PI)];
  const angle = Math.atan2(2 * q, p - r) / 2;
  const swap = Math.abs(Math.cos(angle - expected)) < Math.SQRT1_2;
  const turned = (angle * 180) / Math.PI + (swap ? 90 : 0);
  return swap ? [short, long, wrap(turned)] : [long, short, wrap(turned)];
}

/** Een ellips is na een halve slag gelijk; houd de hoek tussen -90 en 90 graden. */
const wrap = (degrees: number): number => degrees - 180 * Math.round(degrees / 180);

/**
 * Past de afbeelding toe op de gemarkeerde commando's. Ook hun beginpunt gaat mee: een niet gemarkeerd
 * buursegment blijft daardoor aansluiten en rekt mee. De andere punten blijven op hun plek.
 */
export function transformCmds(cmds: Cmd[], marked: ReadonlySet<number>, m: Matrix, decimals: number): Cmd[] {
  if (m.every((n, i) => n === IDENTITY[i])) return structuredClone(cmds);
  const segs = resolve(cmds);
  const to = (p: Pt): Pt => {
    const q = apply(m, p);
    return { x: round(q.x, decimals), y: round(q.y, decimals) };
  };

  // Een Z heeft geen eigen eindpunt: dat is de M waarmee het subpad begon.
  let start = 0;
  const owner = cmds.map((c, i) => {
    if (c.type === 'M') start = i;
    return c.type === 'Z' ? start : i;
  });
  const moved = new Set<number>();
  for (const i of marked) {
    moved.add(owner[i]);
    if (i > 0 && cmds[i].type !== 'M') moved.add(owner[i - 1]);
  }
  const ends = segs.map((s, i) => (moved.has(owner[i]) ? to(s.end) : s.end));

  return cmds.map((cmd, i): Cmd => {
    const { c1, c2, start: from, end: until } = segs[i];
    const { type, v } = cmd;
    const own = marked.has(i);
    const end = ends[i];
    const xy = (p: Pt): number[] => {
      const q = own ? to(p) : p;
      return [q.x, q.y];
    };
    // De spiegeling van S en T klopt niet meer als maar een van beide buren meegaat.
    const brokenMirror = own !== marked.has(i - 1);
    const prev = cmds[i - 1]?.type;
    switch (type) {
      case 'H':
        return end.y === ends[i - 1].y ? { type, v: [end.x] } : { type: 'L', v: [end.x, end.y] };
      case 'V':
        return end.x === ends[i - 1].x ? { type, v: [end.y] } : { type: 'L', v: [end.x, end.y] };
      case 'C':
        return { type, v: [...xy(c1!), ...xy(c2!), end.x, end.y] };
      case 'S':
        // Alleen een gemarkeerde S legt zijn vorm vast; een buur mag vloeiend blijven aansluiten.
        if (own && brokenMirror && (prev === 'C' || prev === 'S')) {
          return { type: 'C', v: [...xy(c1!), ...xy(c2!), end.x, end.y] };
        }
        return { type, v: [...xy(c2!), end.x, end.y] };
      case 'Q':
        return { type, v: [...xy(c1!), end.x, end.y] };
      case 'T':
        // Hier ook bij een buur, anders veranderen alle volgende T's mee.
        if (brokenMirror && (prev === 'Q' || prev === 'T')) return { type: 'Q', v: [...xy(c1!), end.x, end.y] };
        return { type, v: [end.x, end.y] };
      case 'A': {
        if (!own) return { type, v: [...v.slice(0, 5), end.x, end.y] };
        const [rx, ry, angle] = transformRadii(m, v[0], v[1], v[2]);
        // Bij een halve ellips verschuift een te ruim afgeronde straal het midden zichtbaar; rond dan naar beneden af.
        const phi = (v[2] * Math.PI) / 180;
        const dx = (from.x - until.x) / 2;
        const dy = (from.y - until.y) / 2;
        const fit = ((dx * Math.cos(phi) + dy * Math.sin(phi)) / v[0]) ** 2 + ((dy * Math.cos(phi) - dx * Math.sin(phi)) / v[1]) ** 2;
        const f = 10 ** decimals;
        const size = (n: number): number => (fit > 0.999 ? Math.floor(n * f + 1e-6) / f : round(n, decimals));
        const sweep = determinant(m) < 0 ? 1 - v[4] : v[4]; // spiegelen keert de draairichting om
        return { type, v: [size(rx), size(ry), round(angle, 3), v[3], sweep, end.x, end.y] };
      }
      case 'Z':
        return cmd;
      default:
        return { type, v: [end.x, end.y] };
    }
  });
}
