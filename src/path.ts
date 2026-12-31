import { PARAMS, type Cmd, type CmdType } from './model.js';

export interface Pt {
  x: number;
  y: number;
}

/** Een commando met alle impliciete punten uitgerekend. */
export interface Seg {
  start: Pt;
  end: Pt;
  /** Eerste controlepunt; bij S en T is dit de spiegeling van het vorige. */
  c1?: Pt;
  /** Tweede controlepunt (C en S). */
  c2?: Pt;
}

export type HandleName = 'end' | 'c1' | 'c2' | 'rx' | 'ry';

export const round = (n: number, decimals: number): number => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f + 0; // + 0 maakt van -0 gewoon 0
};

const dist = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);
const mirror = (p: Pt, around: Pt): Pt => ({ x: 2 * around.x - p.x, y: 2 * around.y - p.y });

export function resolve(cmds: Cmd[]): Seg[] {
  const segs: Seg[] = [];
  let cur: Pt = { x: 0, y: 0 };
  let sub: Pt = cur;
  cmds.forEach((cmd, i) => {
    const v = cmd.v;
    const seg: Seg = { start: cur, end: cur };
    const prev = segs[i - 1];
    const prevType = cmds[i - 1]?.type;
    switch (cmd.type) {
      case 'M':
        seg.end = sub = { x: v[0], y: v[1] };
        break;
      case 'L':
        seg.end = { x: v[0], y: v[1] };
        break;
      case 'H':
        seg.end = { x: v[0], y: cur.y };
        break;
      case 'V':
        seg.end = { x: cur.x, y: v[0] };
        break;
      case 'C':
        seg.c1 = { x: v[0], y: v[1] };
        seg.c2 = { x: v[2], y: v[3] };
        seg.end = { x: v[4], y: v[5] };
        break;
      case 'S':
        seg.c1 = prev?.c2 && (prevType === 'C' || prevType === 'S') ? mirror(prev.c2, cur) : cur;
        seg.c2 = { x: v[0], y: v[1] };
        seg.end = { x: v[2], y: v[3] };
        break;
      case 'Q':
        seg.c1 = { x: v[0], y: v[1] };
        seg.end = { x: v[2], y: v[3] };
        break;
      case 'T':
        seg.c1 = prev?.c1 && (prevType === 'Q' || prevType === 'T') ? mirror(prev.c1, cur) : cur;
        seg.end = { x: v[0], y: v[1] };
        break;
      case 'A':
        seg.end = { x: v[5], y: v[6] };
        break;
      case 'Z':
        seg.end = sub;
        break;
    }
    cur = seg.end;
    segs.push(seg);
  });
  return segs;
}

export const toD = (cmds: Cmd[]): string => cmds.map((c) => c.type + c.v.join(' ')).join(' ');

/** Een los segment als zelfstandig pad, om het te kunnen markeren. */
export function segmentD(cmd: Cmd, s: Seg): string {
  const p = (q: Pt): string => `${q.x} ${q.y}`;
  const from = `M${p(s.start)} `;
  switch (cmd.type) {
    case 'M':
      return '';
    case 'C':
    case 'S':
      return `${from}C${p(s.c1!)} ${p(s.c2!)} ${p(s.end)}`;
    case 'Q':
    case 'T':
      return `${from}Q${p(s.c1!)} ${p(s.end)}`;
    case 'A':
      return `${from}A${cmd.v.join(' ')}`;
    default:
      return `${from}L${p(s.end)}`;
  }
}

/** De punten die bij dit commando met de muis te verslepen zijn. */
export function handles(cmd: Cmd, s: Seg): Partial<Record<HandleName, Pt>> {
  switch (cmd.type) {
    case 'Z':
      return {};
    case 'C':
      return { end: s.end, c1: s.c1, c2: s.c2 };
    case 'S':
      return { end: s.end, c2: s.c2 };
    case 'Q':
      return { end: s.end, c1: s.c1 };
    case 'A': {
      // Straalhandles staan t.o.v. het midden van de koorde: dat punt blijft
      // tijdens het slepen op zijn plek, het echte middelpunt van de boog niet.
      const [rx, ry, rot] = cmd.v;
      const m = arcAnchor(s);
      const a = (rot * Math.PI) / 180;
      return {
        end: s.end,
        rx: { x: m.x + rx * Math.cos(a), y: m.y + rx * Math.sin(a) },
        ry: { x: m.x - ry * Math.sin(a), y: m.y + ry * Math.cos(a) },
      };
    }
    default:
      return { end: s.end };
  }
}

export const arcAnchor = (s: Seg): Pt => ({
  x: (s.start.x + s.end.x) / 2,
  y: (s.start.y + s.end.y) / 2,
});

export function moveHandle(cmd: Cmd, s: Seg, name: HandleName, p: Pt, decimals: number): void {
  const v = cmd.v;
  if (name === 'end') {
    if (cmd.type === 'H') v[0] = p.x;
    else if (cmd.type === 'V') v[0] = p.y;
    else v.splice(-2, 2, p.x, p.y);
  } else if (name === 'c1') {
    v.splice(0, 2, p.x, p.y);
  } else if (name === 'c2') {
    v.splice(cmd.type === 'C' ? 2 : 0, 2, p.x, p.y);
  } else {
    const m = arcAnchor(s);
    const dx = p.x - m.x;
    const dy = p.y - m.y;
    if (name === 'rx') {
      v[0] = round(Math.hypot(dx, dy), decimals);
      v[2] = round((Math.atan2(dy, dx) * 180) / Math.PI, 1);
    } else {
      const a = (v[2] * Math.PI) / 180;
      v[1] = round(Math.abs(dy * Math.cos(a) - dx * Math.sin(a)), decimals);
    }
  }
}

/** Nieuw commando van start naar end, met bruikbare beginposities voor de handles. */
export function createCmd(type: CmdType, start: Pt, end: Pt, decimals: number): Cmd {
  const r = (n: number): number => round(n, decimals);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  // Punt op fractie t van de lijn, een kwart lengte opzij: zo is de curve direct zichtbaar.
  const bow = (t: number): number[] => [
    r(start.x + dx * t + dy * 0.25),
    r(start.y + dy * t - dx * 0.25),
  ];
  const e = [end.x, end.y];
  switch (type) {
    case 'H':
      return { type, v: [end.x] };
    case 'V':
      return { type, v: [end.y] };
    case 'C':
      return { type, v: [...bow(1 / 3), ...bow(2 / 3), ...e] };
    case 'S':
      return { type, v: [...bow(2 / 3), ...e] };
    case 'Q':
      return { type, v: [...bow(1 / 2), ...e] };
    case 'A': {
      const radius = r(dist(start, end) * 0.75);
      return { type, v: [radius, radius, 0, 0, 1, ...e] };
    }
    case 'Z':
      return { type, v: [] };
    default:
      return { type, v: e };
  }
}

/** Leest een d-attribuut en maakt alle coördinaten absoluut. Stopt bij de eerste fout, net als een browser. */
export const parseD = (d: string, decimals = 4): Cmd[] => parsePath(d, null, decimals).cmds;

/** Huidig punt en begin van het subpad waarop een los stuk pad aansluit. */
export interface Origin {
  cur: Pt;
  sub: Pt;
}

/**
 * Leest geplakte tekst: kale path-commando's, of SVG-code met een of meer d-attributen.
 * Geeft een foutmelding in plaats van stilzwijgend een deel over te slaan.
 */
export function parsePasted(text: string, origin: Origin | null): { cmds: Cmd[]; error: string } {
  const attrs = [...text.matchAll(/(?:^|\s)d\s*=\s*(["'])(.*?)\1/gs)].map((m) => m[2]);
  const cmds: Cmd[] = [];
  let from = origin;
  for (const d of attrs.length ? attrs : [text]) {
    const part = parsePath(d, from);
    if (part.rest) {
      const missingM = !from && !part.cmds.length && /^[lvhcsqtaz]/i.test(part.rest);
      const shown = part.rest.length > 30 ? `${part.rest.slice(0, 30)}…` : part.rest;
      return { cmds: [], error: missingM ? 'Een leeg pad moet met M beginnen.' : `Niet te lezen vanaf: ${shown}` };
    }
    if (!part.cmds.length) continue;
    cmds.push(...part.cmds);
    from = part.end;
  }
  return { cmds, error: '' };
}

/** `rest` is de tekst vanaf het eerste onleesbare commando. */
function parsePath(d: string, origin: Origin | null = null, decimals = 4): { cmds: Cmd[]; rest: string; end: Origin } {
  const out: Cmd[] = [];
  let good = 0;
  const result = (): { cmds: Cmd[]; rest: string; end: Origin } => ({
    cmds: out,
    rest: d.slice(good).replace(/^[\s,]+|[\s,]+$/g, ''),
    end: { cur, sub },
  });
  const number = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
  const flag = /[\s,]*([01])/y;
  const letter = /[\s,]*([MLVHCSQTAZmlvhcsqtaz])/y;
  let pos = 0;
  const read = (re: RegExp): string | null => {
    re.lastIndex = pos;
    const m = re.exec(d);
    if (!m) return null;
    pos = re.lastIndex;
    return m[1];
  };

  let cur: Pt = origin?.cur ?? { x: 0, y: 0 };
  let sub: Pt = origin?.sub ?? cur;
  for (let l = read(letter); l; l = read(letter)) {
    let type = l.toUpperCase() as CmdType;
    // Een m aan het begin van een pad is volgens de SVG-standaard absoluut.
    const relativeM = out.length > 0;
    const relative = l !== type;
    if (!out.length && !origin && type !== 'M') return result();
    if (type === 'Z') {
      out.push({ type, v: [] });
      good = pos;
      cur = sub;
      continue;
    }
    for (let first = true; ; first = false) {
      const v: number[] = [];
      for (const param of PARAMS[type]) {
        const token = read(param === 'large-arc' || param === 'sweep' ? flag : number);
        if (token === null) break;
        v.push(Number(token));
      }
      if (v.length < PARAMS[type].length) {
        if (first || v.length) return result();
        break; // geen verdere herhalingen van dit commando
      }
      if (relative && (type !== 'M' || relativeM)) {
        PARAMS[type].forEach((param, i) => {
          if (/^x\d?$/.test(param)) v[i] += cur.x;
          else if (/^y\d?$/.test(param)) v[i] += cur.y;
        });
      }
      if (type === 'A') {
        v[0] = Math.abs(v[0]);
        v[1] = Math.abs(v[1]);
      }
      const n = v.length;
      if (type === 'H') cur = { x: v[0], y: cur.y };
      else if (type === 'V') cur = { x: cur.x, y: v[0] };
      else cur = { x: v[n - 2], y: v[n - 1] };
      if (type === 'M') sub = cur;
      out.push({ type, v: v.map((x) => round(x, decimals)) });
      good = pos;
      if (type === 'M') type = 'L'; // extra coördinaten na M zijn lijnen
    }
  }
  return result();
}
