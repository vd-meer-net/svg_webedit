import type { Cmd } from './model.js';
import { round, type Pt, type Seg } from './path.js';

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

interface Arc {
  center: Pt;
  rx: number;
  ry: number;
  /** Rotatie, beginhoek en doorlopen hoek in radialen. */
  phi: number;
  from: number;
  sweep: number;
}

/** Middelpunt en hoeken van een boog (SVG-specificatie, bijlage B.2.4); null als het een rechte lijn is. */
function arcOf(cmd: Cmd, { start, end }: Seg): Arc | null {
  let [rx, ry] = cmd.v;
  const [, , rotation, large, sweepFlag] = cmd.v;
  if (!rx || !ry || (start.x === end.x && start.y === end.y)) return null;
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (start.x - end.x) / 2;
  const dy = (start.y - end.y) / 2;
  const x = cos * dx + sin * dy;
  const y = -sin * dx + cos * dy;
  // Te kleine stralen worden opgeschaald tot de boog precies past.
  const lambda = (x / rx) ** 2 + (y / ry) ** 2;
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const k = (large === sweepFlag ? -1 : 1) * Math.sqrt(Math.max(0, 1 / Math.min(1, lambda) - 1));
  const cx = (k * rx * y) / ry;
  const cy = (-k * ry * x) / rx;
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let sweep = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - from;
  if (sweepFlag && sweep < 0) sweep += 2 * Math.PI;
  if (!sweepFlag && sweep > 0) sweep -= 2 * Math.PI;
  return {
    center: { x: cos * cx - sin * cy + (start.x + end.x) / 2, y: sin * cx + cos * cy + (start.y + end.y) / 2 },
    rx, ry, phi, from, sweep,
  };
}

/** Punt op het segment; t loopt van 0 (begin) tot 1 (eind). */
export function pointAt(cmd: Cmd, s: Seg, t: number): Pt {
  if (cmd.type === 'A') {
    const arc = arcOf(cmd, s);
    if (arc) {
      const a = arc.from + arc.sweep * t;
      const x = arc.rx * Math.cos(a);
      const y = arc.ry * Math.sin(a);
      return {
        x: arc.center.x + x * Math.cos(arc.phi) - y * Math.sin(arc.phi),
        y: arc.center.y + x * Math.sin(arc.phi) + y * Math.cos(arc.phi),
      };
    }
  }
  // Curves: herhaald interpoleren tussen de controlepunten (De Casteljau).
  let points = [s.start, s.c1, s.c2, s.end].filter((p) => p !== undefined);
  while (points.length > 1) points = points.slice(1).map((p, i) => lerp(points[i], p, t));
  return points[0];
}

export function canSplit(cmd: Cmd | undefined, s: Seg | undefined): boolean {
  if (!cmd || !s || cmd.type === 'M') return false;
  return [0.25, 0.5, 1].some((t) => {
    const p = pointAt(cmd, s, t);
    return p.x !== s.start.x || p.y !== s.start.y;
  });
}

/** De t waarvan het punt het dichtst bij p ligt, met een kleine marge tot de uiteinden. */
export function nearestT(cmd: Cmd, s: Seg, p: Pt): number {
  const distance = (t: number): number => {
    const q = pointAt(cmd, s, t);
    return Math.hypot(q.x - p.x, q.y - p.y);
  };
  let best = 0.5;
  let step = 0.01;
  for (let i = 1; i < 100; i++) if (distance(i / 100) < distance(best)) best = i / 100;
  while (step > 1e-5) {
    step /= 2;
    for (const t of [best - step, best + step]) if (distance(t) < distance(best)) best = t;
  }
  return Math.min(0.99, Math.max(0.01, best));
}

/** Knipt een segment op t in twee commando's die samen dezelfde lijn volgen. */
export function splitCmd(cmd: Cmd, s: Seg, t: number, decimals: number): [Cmd, Cmd] {
  const r = (n: number): number => round(n, decimals);
  const xy = (...points: Pt[]): number[] => points.flatMap((p) => [r(p.x), r(p.y)]);
  const mid = pointAt(cmd, s, t);
  switch (cmd.type) {
    case 'H':
      return [{ type: 'H', v: [r(mid.x)] }, cmd];
    case 'V':
      return [{ type: 'V', v: [r(mid.y)] }, cmd];
    case 'C':
    case 'S': {
      // S wordt C: de handles van de delen zijn geen spiegeling meer van het vorige commando.
      const a = lerp(s.start, s.c1!, t);
      const b = lerp(s.c1!, s.c2!, t);
      const c = lerp(s.c2!, s.end, t);
      return [
        { type: 'C', v: xy(a, lerp(a, b, t), mid) },
        { type: 'C', v: [...xy(lerp(b, c, t), c), s.end.x, s.end.y] },
      ];
    }
    case 'Q':
    case 'T':
      return [
        { type: 'Q', v: xy(lerp(s.start, s.c1!, t), mid) },
        { type: 'Q', v: [...xy(lerp(s.c1!, s.end, t)), s.end.x, s.end.y] },
      ];
    case 'A': {
      const arc = arcOf(cmd, s);
      const rx = r(arc?.rx ?? cmd.v[0]);
      const ry = r(arc?.ry ?? cmd.v[1]);
      const large = (part: number): number => (Math.abs(arc?.sweep ?? 0) * part > Math.PI ? 1 : 0);
      const [, , rotation, , sweep] = cmd.v;
      return [
        { type: 'A', v: [rx, ry, rotation, large(t), sweep, ...xy(mid)] },
        { type: 'A', v: [rx, ry, rotation, large(1 - t), sweep, s.end.x, s.end.y] },
      ];
    }
    default: // L en Z: een lijn naar het knippunt, daarna het oorspronkelijke commando
      return [{ type: 'L', v: xy(mid) }, cmd];
  }
}
