export type CmdType = 'M' | 'L' | 'V' | 'H' | 'C' | 'S' | 'Q' | 'T' | 'A' | 'Z';

/** Eén path-commando; coördinaten zijn altijd absoluut. */
export interface Cmd {
  type: CmdType;
  v: number[];
}

/** Een map bevat precies één pad (een lijst commando's) en eventueel submappen. */
export interface Folder {
  id: string;
  name: string;
  visible: boolean;
  open: boolean;
  /** Kleuren blijven bewaard als vulling of lijn uit staat. */
  fill: string;
  fillOn: boolean;
  stroke: string;
  strokeOn: boolean;
  strokeWidth: number;
  /** Overige SVG-attributen die bij het openen bewaard blijven, zoals fill-rule. */
  attrs: Record<string, string>;
  cmds: Cmd[];
  children: Folder[];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Hulpkader op het tekenvel; wordt niet geëxporteerd. */
export interface Frame extends Rect {
  on: boolean;
}

/** Achtergrondafbeelding om over te trekken; wordt niet geëxporteerd. */
export interface Background extends Rect {
  /** Verwijst naar de afbeelding in images.ts. */
  image: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
}

export interface Doc {
  x: number;
  y: number;
  width: number;
  height: number;
  folders: Folder[];
  frame: Frame;
  background: Background | null;
}

export const COMMANDS: { type: CmdType; label: string }[] = [
  { type: 'M', label: 'Move to' },
  { type: 'L', label: 'Line to' },
  { type: 'V', label: 'Vertical Line to' },
  { type: 'H', label: 'Horizontal Line to' },
  { type: 'C', label: 'Curve to' },
  { type: 'S', label: 'Shorthand Curve to' },
  { type: 'Q', label: 'Quadratic Bezier Curve to' },
  { type: 'T', label: 'Shorthand Quadratic Bezier Curve to' },
  { type: 'A', label: 'Elliptical Arc' },
  { type: 'Z', label: 'Close Path' },
];

/** Betekenis van iedere waarde per commando (volgorde zoals in het d-attribuut). */
export const PARAMS: Record<CmdType, string[]> = {
  M: ['x', 'y'],
  L: ['x', 'y'],
  V: ['y'],
  H: ['x'],
  C: ['x1', 'y1', 'x2', 'y2', 'x', 'y'],
  S: ['x2', 'y2', 'x', 'y'],
  Q: ['x1', 'y1', 'x', 'y'],
  T: ['x', 'y'],
  A: ['rx', 'ry', 'rotatie', 'large-arc', 'sweep', 'x', 'y'],
  Z: [],
};

export function newFolder(name: string): Folder {
  return {
    id: Math.random().toString(36).slice(2, 11),
    name,
    visible: true,
    open: true,
    fill: '#e08a2e',
    fillOn: false,
    stroke: '#000000',
    strokeOn: true,
    strokeWidth: 0.5,
    attrs: {},
    cmds: [],
    children: [],
  };
}

export function newDoc(size: Rect = { x: 0, y: 0, width: 48, height: 48 }): Doc {
  return { ...size, folders: [newFolder('Map 1')], frame: defaultFrame(size), background: null };
}

/** Kader met een marge van 1/12 van het vel (4 bij een vel van 48). */
export function defaultFrame({ x, y, width, height }: Rect): Frame {
  const r = (n: number): number => Math.round(n * 100) / 100;
  return { on: false, x: r(x + width / 12), y: r(y + height / 12), width: r((width * 5) / 6), height: r((height * 5) / 6) };
}

export interface Located {
  folder: Folder;
  siblings: Folder[];
  index: number;
  /** Bovenliggende mappen, buitenste eerst. */
  parents: Folder[];
}

export function locate(list: Folder[], id: string, parents: Folder[] = []): Located | null {
  for (let index = 0; index < list.length; index++) {
    const folder = list[index];
    if (folder.id === id) return { folder, siblings: list, index, parents };
    const hit = locate(folder.children, id, [...parents, folder]);
    if (hit) return hit;
  }
  return null;
}
