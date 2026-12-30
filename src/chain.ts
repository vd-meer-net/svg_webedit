import type { Cmd, Doc, Folder } from './model.js';
import { resolve, round, toD, type Pt, type Seg } from './path.js';

/** Punten die dichter bij elkaar liggen dan dit, gelden als hetzelfde punt. */
const TOLERANCE = 0.005;

/** Verbinding tussen twee punten, al in de juiste richting gezet. */
interface Link {
  to: number;
  cmd: Cmd;
  /** Herkomst van het segment; leeg voor een ingevoegde lijn. */
  source: string;
  current: boolean;
  reversed: boolean;
}

interface Node extends Pt {
  links: Link[];
}

interface Step {
  node: number;
  /** Mogelijke verbindingen vanaf het vorige punt, de beste eerst. */
  options: Link[];
  choice: number;
}

const r = (p: Pt): number[] => [round(p.x, 4), round(p.y, 4)];

/** Het segment als zelfstandig commando, desgewenst van eind naar begin. */
function standalone(cmd: Cmd, s: Seg, reversed: boolean): Cmd {
  const to = r(reversed ? s.start : s.end);
  switch (cmd.type) {
    case 'C':
    case 'S':
      return { type: 'C', v: reversed ? [...r(s.c2!), ...r(s.c1!), ...to] : [...r(s.c1!), ...r(s.c2!), ...to] };
    case 'Q':
    case 'T':
      return { type: 'Q', v: [...r(s.c1!), ...to] };
    case 'A': {
      const [rx, ry, rotation, large, sweep] = cmd.v;
      return { type: 'A', v: [rx, ry, rotation, large, reversed ? 1 - sweep : sweep, ...to] };
    }
    case 'H':
      return { type: 'H', v: [to[0]] };
    case 'V':
      return { type: 'V', v: [to[1]] };
    default:
      return { type: 'L', v: to };
  }
}

/** Een reeks aangeklikte punten waaruit een nieuw pad ontstaat. */
export class Chain {
  readonly nodes: Node[] = [];
  readonly steps: Step[] = [];
  private cells = new Map<string, number[]>();

  /** Verzamelt de punten en segmenten van alle zichtbare mappen. */
  constructor(doc: Doc, currentId: string) {
    const walk = (list: Folder[]): void => {
      for (const f of list) {
        if (!f.visible) continue;
        const segs = resolve(f.cmds);
        f.cmds.forEach((cmd, i) => {
          const s = segs[i];
          const end = this.node(s.end);
          if (cmd.type === 'M') return;
          const start = this.node(s.start);
          if (start === end) return;
          const common = { source: `${f.id}:${i}`, current: f.id === currentId };
          this.nodes[start].links.push({ ...common, to: end, cmd: standalone(cmd, s, false), reversed: false });
          this.nodes[end].links.push({ ...common, to: start, cmd: standalone(cmd, s, true), reversed: true });
        });
        walk(f.children);
      }
    };
    walk(doc.folders);
  }

  /** Index van het punt op deze plek; maakt het aan als het nog niet bestaat. */
  private node(p: Pt): number {
    const cx = Math.floor(p.x / TOLERANCE);
    const cy = Math.floor(p.y / TOLERANCE);
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const i of this.cells.get(`${x},${y}`) ?? []) {
          if (Math.hypot(this.nodes[i].x - p.x, this.nodes[i].y - p.y) < TOLERANCE) return i;
        }
      }
    }
    const index = this.nodes.push({ x: p.x, y: p.y, links: [] }) - 1;
    const key = `${cx},${cy}`;
    this.cells.set(key, [...(this.cells.get(key) ?? []), index]);
    return index;
  }

  /** Voegt een punt toe. Nogmaals het laatste punt kiezen wisselt van verbinding. */
  pick(node: number): void {
    const last = this.steps.at(-1);
    if (!last) {
      this.steps.push({ node, options: [], choice: 0 });
      return;
    }
    if (last.node === node) {
      if (last.options.length) last.choice = (last.choice + 1) % last.options.length;
      return;
    }
    const used = new Set(this.links.map((l) => l.source));
    // Voorkeur: nog niet gebruikt, dan de huidige map, dan de oorspronkelijke richting.
    const score = (l: Link): number => (used.has(l.source) ? 4 : 0) + (l.current ? 0 : 2) + (l.reversed ? 1 : 0);
    const line: Link = { to: node, cmd: { type: 'L', v: r(this.nodes[node]) }, source: '', current: false, reversed: false };
    const seen = new Set<string>();
    const options = [...this.nodes[last.node].links.filter((l) => l.to === node).sort((a, b) => score(a) - score(b)), line]
      .filter((l) => {
        // Gelijke lijnen (bijvoorbeeld een gedeelde grens) tellen als één keuze.
        const shape = 'HVL'.includes(l.cmd.type) ? 'lijn' : toD([l.cmd]);
        return !seen.has(shape) && seen.add(shape);
      });
    this.steps.push({ node, options, choice: 0 });
  }

  undo(): void {
    this.steps.pop();
  }

  private get links(): Link[] {
    return this.steps.slice(1).map((s) => s.options[s.choice]);
  }

  get lineCount(): number {
    return this.links.filter((l) => !l.source).length;
  }

  get segmentCount(): number {
    return this.links.length - this.lineCount;
  }

  /** Het nieuwe pad; gesloten met Z als het eindigt waar het begon. */
  toCmds(): Cmd[] {
    const first = this.steps[0];
    if (!first) return [];
    const cmds: Cmd[] = [{ type: 'M', v: r(this.nodes[first.node]) }, ...this.links.map((l) => ({ ...l.cmd, v: [...l.cmd.v] }))];
    if (this.steps.length > 2 && this.steps.at(-1)!.node === first.node) {
      if ('HVL'.includes(cmds.at(-1)!.type)) cmds.pop();
      cmds.push({ type: 'Z', v: [] });
    }
    return cmds;
  }
}
