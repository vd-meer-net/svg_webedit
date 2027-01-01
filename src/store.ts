import { Chain } from './chain.js';
import { extract } from './extract.js';
import { defaultFrame, locate, newDoc, newFolder, PARAMS, type Cmd, type CmdType, type Doc, type Folder } from './model.js';
import { createCmd, parsePasted, resolve, round, toD, type Origin, type Pt } from './path.js';
import { reverse } from './reverse.js';
import { canSplit, splitCmd } from './split.js';
import { subpath, transformCmds, type Matrix } from './transform.js';

/**
 * all  = structuur gewijzigd, alles opnieuw opbouwen
 * geom = alleen waarden of stijl van de huidige map gewijzigd
 * sel  = alleen het geselecteerde commando gewijzigd
 */
export type Change = 'all' | 'geom' | 'sel';

const STORAGE_KEY = 'svg-webedit';

export class Store {
  doc: Doc;
  folderId: string;
  /** Index van het geselecteerde commando, of -1. */
  sel = -1;
  /** Samen geselecteerde commando's, om te schalen, draaien of verwijderen; leeg bij een gewone selectie. */
  marked = new Set<number>();
  /** Het geselecteerde commando volgt de muis totdat er geklikt wordt. */
  placing = false;
  /** Plek (0-1) van de schuif op het geselecteerde segment tijdens het splitsen, anders null. */
  splitting: number | null = null;
  /** Aangeklikte punten waaruit een nieuw pad wordt gevormd, of null. */
  chain: Chain | null = null;

  private listeners: ((c: Change) => void)[] = [];
  private history: string[];
  private pos = 0;
  private selBeforePlacing = -1;

  /** Er was geen bewaarde tekening bij het openen van de pagina. */
  readonly firstVisit: boolean;

  constructor() {
    const saved = load();
    this.firstVisit = !saved;
    this.doc = saved ?? newDoc();
    this.folderId = this.doc.folders[0].id;
    this.sel = this.folder.cmds.length - 1;
    this.history = [JSON.stringify(this.doc)];
  }

  /** Toont een voorbeeld als beginpunt, tenzij de gebruiker intussen al begonnen is. */
  showExample(doc: Doc): boolean {
    if (this.canUndo || this.placing || this.chain) return false;
    this.doc = doc;
    this.folderId = doc.folders[0].id;
    this.sel = -1;
    this.history = [JSON.stringify(doc)];
    this.emit('all');
    return true;
  }

  on(fn: (c: Change) => void): void {
    this.listeners.push(fn);
  }

  emit(c: Change): void {
    this.listeners.forEach((fn) => fn(c));
  }

  get folder(): Folder {
    return locate(this.doc.folders, this.folderId)?.folder ?? this.doc.folders[0];
  }

  get cmd(): Cmd | undefined {
    return this.folder.cmds[this.sel];
  }

  // --- geschiedenis -------------------------------------------------------

  get canUndo(): boolean {
    return this.pos > 0;
  }

  get canRedo(): boolean {
    return this.pos < this.history.length - 1;
  }

  /** Legt de huidige toestand vast als stap voor ongedaan maken. */
  commit(change: Change = 'all'): void {
    const json = JSON.stringify(this.doc);
    if (json !== this.history[this.pos]) {
      this.history.splice(this.pos + 1, Infinity, json);
      if (this.history.length > 200) this.history.shift();
      this.pos = this.history.length - 1;
      save(json);
    }
    this.emit(change);
  }

  step(delta: -1 | 1): void {
    if (this.chain) {
      if (delta < 0) this.unpick();
      return;
    }
    if (this.cancelPlacing()) return;
    const json = this.history[this.pos + delta];
    if (json === undefined) return;
    const { id, cmds } = this.folder;
    this.pos += delta;
    this.doc = JSON.parse(json) as Doc;
    save(json);
    this.folderId = this.folder.id;
    // De selectie blijft alleen staan als ze nog bij dezelfde regels hoort.
    if (this.folderId !== id || this.folder.cmds.length !== cmds.length) this.marked.clear();
    this.sel = Math.min(this.sel, this.folder.cmds.length - 1);
    this.emit('all');
  }

  // --- commando's ---------------------------------------------------------

  select(index: number): void {
    if (this.splitting !== null || this.chain) this.cancelPlacing();
    if (this.placing) {
      if (index === this.sel) return this.finishPlacing();
      if (index > this.sel) index--;
      this.cancelPlacing();
    }
    if (index === this.sel && !this.marked.size) return;
    this.marked.clear();
    this.sel = index;
    this.emit('sel');
  }

  /** Voegt een commando toe aan de gezamenlijke selectie, of haalt het eruit. */
  toggleMark(index: number): void {
    if (this.placing) return this.select(index);
    this.cancelPlacing();
    if (!this.marked.size && this.cmd) this.marked.add(this.sel);
    if (this.marked.has(index) && this.marked.size > 1) this.marked.delete(index);
    else this.marked.add(index);
    this.sel = this.marked.has(index) ? index : [...this.marked].at(-1)!;
    this.emit('sel');
  }

  /** Selecteert alles van het huidige commando tot en met index. */
  markRange(index: number): void {
    if (this.placing || !this.cmd) return this.select(index);
    this.cancelPlacing();
    const from = Math.min(index, this.sel);
    const to = Math.max(index, this.sel);
    this.marked = new Set(Array.from({ length: to - from + 1 }, (_, k) => from + k));
    this.emit('sel');
  }

  /** Selecteert het hele subpad rond index, eventueel naast wat al geselecteerd is. */
  markSubpath(index: number, add = false): void {
    if (!this.folder.cmds[index]) return;
    this.cancelPlacing();
    if (!add) this.marked.clear();
    for (const i of subpath(this.folder.cmds, index)) this.marked.add(i);
    this.sel = index;
    this.emit('sel');
  }

  clearMarks(): boolean {
    if (!this.marked.size) return false;
    this.marked.clear();
    this.emit('sel');
    return true;
  }

  /** Zet de commando's om vanuit hun toestand aan het begin van de sleepbeweging, zodat afronding niet optelt. */
  transform(original: Cmd[], m: Matrix, decimals: number): void {
    const { folder } = this;
    const before = folder.cmds;
    folder.cmds = transformCmds(original, this.marked, m, decimals);
    // Een gedraaide H of V wordt een L; dan moet ook de lijst opnieuw.
    this.emit(folder.cmds.some((c, i) => c.type !== before[i].type) ? 'all' : 'geom');
  }

  /** Een pad moet met M beginnen. */
  canInsert(type: CmdType): boolean {
    const n = this.folder.cmds.length - (this.placing ? 1 : 0);
    return type === 'M' || n > 0;
  }

  /** Voegt een commando in na de selectie (of achteraan) en laat het eindpunt de muis volgen. */
  insert(type: CmdType, mouse: Pt | null, decimals: number): void {
    if (!this.canInsert(type)) return;
    this.cancelPlacing();
    this.marked.clear();
    const { cmds } = this.folder;
    this.selBeforePlacing = this.sel;
    if (this.sel < 0) this.sel = cmds.length - 1;
    const start = resolve(cmds)[this.sel]?.end ?? { x: this.doc.x, y: this.doc.y };
    cmds.splice(++this.sel, 0, createCmd(type, start, mouse ?? start, decimals));
    if (type === 'Z') return this.commit();
    this.placing = true;
    this.emit('all');
  }

  placeAt(p: Pt, decimals: number): void {
    const { cmds } = this.folder;
    const { start } = resolve(cmds)[this.sel];
    cmds[this.sel] = createCmd(cmds[this.sel].type, start, p, decimals);
    this.emit('geom');
  }

  finishPlacing(): void {
    this.placing = false;
    this.commit();
  }

  /** Breekt een lopende muisactie (plaatsen, splitsen of punten kiezen) af. */
  cancelPlacing(): boolean {
    if (this.chain) {
      this.chain = null;
      this.emit('sel');
      return true;
    }
    if (this.splitting !== null) {
      this.splitting = null;
      this.emit('sel');
      return true;
    }
    if (!this.placing) return false;
    this.placing = false;
    this.folder.cmds.splice(this.sel, 1);
    this.sel = this.selBeforePlacing;
    this.emit('all');
    return true;
  }

  removeCmd(): void {
    if (this.cancelPlacing() || !this.cmd) return;
    const { cmds } = this.folder;
    const ends = resolve(cmds).map((s) => s.end);
    const gone = this.chosen;
    const kept = cmds.map((cmd, i) => ({ cmd, end: ends[i] })).filter((_, i) => !gone.has(i));
    // Zorg dat het pad geldig blijft: het nieuwe eerste commando wordt een M.
    while (kept[0]?.cmd.type === 'Z') kept.shift();
    if (kept[0] && kept[0].cmd.type !== 'M') kept[0].cmd = { type: 'M', v: [kept[0].end.x, kept[0].end.y] };
    this.folder.cmds = kept.map(({ cmd }) => cmd);
    this.marked.clear();
    this.sel = Math.min(Math.max(Math.min(...gone) - 1, 0), kept.length - 1);
    this.commit();
  }

  startPicking(): void {
    this.cancelPlacing();
    this.marked.clear();
    this.chain = new Chain(this.doc, this.folderId);
    this.emit('sel');
  }

  pick(node: number): void {
    this.chain?.pick(node);
    this.emit('sel');
  }

  unpick(): void {
    this.chain?.undo();
    this.emit('sel');
  }

  /** Zet het nieuwe pad achteraan in een bestaande map, of in een nieuwe als targetId leeg is. */
  finishPicking(targetId: string, name: string): void {
    if (!this.chain || this.chain.steps.length < 2) return;
    const cmds = this.chain.toCmds();
    this.chain = null;
    const target = this.targetFolder(targetId, name);
    target.cmds.push(...cmds);
    this.folderId = target.id;
    this.sel = target.cmds.length - 1;
    this.commit();
  }

  /** Bestaande map, of een nieuwe direct na de huidige als targetId leeg is. */
  private targetFolder(targetId: string, name: string): Folder {
    const found = locate(this.doc.folders, targetId)?.folder;
    if (found) return found;
    const here = locate(this.doc.folders, this.folderId)!;
    const target = this.newFolderLike(here.folder, name.trim());
    here.siblings.splice(here.index + 1, 0, target);
    return target;
  }

  /** De gezamenlijke selectie, of anders het ene geselecteerde commando. */
  private get chosen(): Set<number> {
    return new Set(this.marked.size ? this.marked : this.cmd ? [this.sel] : []);
  }

  /** Een M alleen tekent niets en valt dus niet te kopiëren of te verhuizen. */
  get hasSegments(): boolean {
    return !this.placing && [...this.chosen].some((i) => this.folder.cmds[i].type !== 'M');
  }

  /** De geselecteerde segmenten als zelfstandig pad: alleen commando's, zonder stijl. */
  copyText(): string {
    return this.hasSegments ? toD(extract(this.folder.cmds, this.chosen)) : '';
  }

  /** Verhuist de geselecteerde segmenten naar een andere map; wat achterblijft houdt zijn plek. */
  moveCmds(targetId: string, name: string): void {
    if (!this.hasSegments || targetId === this.folderId) return;
    const source = this.folder;
    const { chosen } = this;
    const moved = extract(source.cmds, chosen);
    source.cmds = extract(source.cmds, new Set([...source.cmds.keys()].filter((i) => !chosen.has(i))));
    const target = this.targetFolder(targetId, name);
    const from = target.cmds.length;
    target.cmds.push(...moved);
    this.folderId = target.id;
    this.marked = new Set(moved.map((_, i) => from + i));
    this.sel = from;
    this.commit();
  }

  /** Keert de richting om van de aansluitende stukken waarin de selectie ligt, en selecteert die stukken. */
  reverseCmds(): void {
    this.cancelPlacing();
    const { cmds, reversed } = reverse(this.folder.cmds, this.chosen);
    if (!reversed.size) return;
    this.folder.cmds = cmds;
    this.marked = reversed;
    this.sel = Math.min(...reversed);
    this.commit();
  }

  get canSplit(): boolean {
    return !this.placing && !this.marked.size && canSplit(this.cmd, resolve(this.folder.cmds)[this.sel]);
  }

  /** Zet de schuif op het geselecteerde segment. */
  slideSplit(t: number): void {
    this.splitting = Math.min(0.99, Math.max(0.01, t));
    this.emit('sel');
  }

  startSplit(): void {
    this.cancelPlacing();
    if (this.canSplit) this.slideSplit(0.5);
  }

  /** Vervangt het segment door twee delen; het eerste deel blijft geselecteerd. */
  finishSplit(decimals: number): void {
    const { cmd, splitting: t } = this;
    if (!cmd || t === null) return;
    this.splitting = null;
    const { cmds } = this.folder;
    const segs = resolve(cmds);
    // Een volgende S of T spiegelt de handle die nu korter wordt; leg zijn huidige vorm daarom vast.
    const next = cmds[this.sel + 1];
    const c1 = segs[this.sel + 1]?.c1;
    if (c1 && ((next.type === 'S' && 'CS'.includes(cmd.type)) || (next.type === 'T' && 'QT'.includes(cmd.type)))) {
      const v = [round(c1.x, decimals), round(c1.y, decimals), ...next.v];
      cmds[this.sel + 1] = { type: next.type === 'S' ? 'C' : 'Q', v };
    }
    cmds.splice(this.sel, 1, ...splitCmd(cmd, segs[this.sel], t, decimals));
    this.commit();
  }

  /** Leest geplakte commando's zoals ze na de selectie (of in een leeg pad) terechtkomen. */
  readPasted(text: string, replace: boolean): { cmds: Cmd[]; error: string } {
    const cmds = replace ? [] : this.folder.cmds.slice(0, this.sel < 0 ? undefined : this.sel + 1);
    const segs = resolve(cmds);
    const origin: Origin | null = segs.length
      ? { cur: segs.at(-1)!.end, sub: segs[cmds.findLastIndex((c) => c.type === 'M')].end }
      : null;
    return parsePasted(text, origin);
  }

  paste(text: string, replace: boolean): boolean {
    this.cancelPlacing();
    const { cmds, error } = this.readPasted(text, replace);
    if (error || !cmds.length) return false;
    this.marked.clear();
    const { folder } = this;
    if (replace) {
      folder.cmds = cmds;
      this.sel = cmds.length - 1;
    } else {
      const at = this.sel < 0 ? folder.cmds.length : this.sel + 1;
      folder.cmds = [...folder.cmds.slice(0, at), ...cmds, ...folder.cmds.slice(at)];
      this.sel = at + cmds.length - 1;
    }
    this.commit();
    return true;
  }

  // --- mappen -------------------------------------------------------------

  selectFolder(id: string): void {
    this.cancelPlacing();
    if (id === this.folderId) return;
    this.marked.clear();
    this.folderId = id;
    this.sel = this.folder.cmds.length - 1;
    this.emit('all');
  }

  /** Eerste vrije naam: Map 1, Map 2, ... */
  freeName(): string {
    let n = 1;
    const names = new Set<string>();
    const collect = (list: Folder[]): void => list.forEach((f) => (names.add(f.name), collect(f.children)));
    collect(this.doc.folders);
    while (names.has(`Map ${n}`)) n++;
    return `Map ${n}`;
  }

  /** Lege map met dezelfde stijl als source. */
  private newFolderLike(source: Folder, name = ''): Folder {
    const { fill, fillOn, stroke, strokeOn, strokeWidth } = source;
    return { ...newFolder(name || this.freeName()), fill, fillOn, stroke, strokeOn, strokeWidth };
  }

  addFolder(inside: boolean): void {
    this.cancelPlacing();
    this.marked.clear();
    const here = locate(this.doc.folders, this.folderId)!;
    const source = here.folder;
    const f = this.newFolderLike(source);
    if (inside) {
      source.children.push(f);
      source.open = true;
    } else {
      here.siblings.splice(here.index + 1, 0, f);
    }
    this.folderId = f.id;
    this.sel = -1;
    this.commit();
  }

  removeFolder(): void {
    this.cancelPlacing();
    this.marked.clear();
    const { siblings, index, parents } = locate(this.doc.folders, this.folderId)!;
    siblings.splice(index, 1);
    if (!this.doc.folders.length) this.doc.folders.push(newFolder('Map 1'));
    const next = siblings[Math.min(index, siblings.length - 1)] ?? parents.at(-1) ?? this.doc.folders[0];
    this.folderId = next.id;
    this.sel = next.cmds.length - 1;
    this.commit();
  }

  moveFolder(id: string, targetId: string, where: 'before' | 'inside' | 'after'): void {
    this.cancelPlacing();
    const from = locate(this.doc.folders, id);
    // Een map kan niet naar zichzelf of naar een eigen submap.
    if (!from || id === targetId || locate(from.folder.children, targetId)) return;
    from.siblings.splice(from.index, 1);
    const to = locate(this.doc.folders, targetId)!;
    if (where === 'inside') {
      to.folder.children.push(from.folder);
      to.folder.open = true;
    } else {
      to.siblings.splice(to.index + (where === 'after' ? 1 : 0), 0, from.folder);
    }
    this.commit();
  }

  replaceDoc(doc: Doc): void {
    this.cancelPlacing();
    this.marked.clear();
    this.doc = doc;
    this.folderId = doc.folders[0].id;
    this.sel = this.folder.cmds.length - 1;
    this.commit();
  }
}

function save(json: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch {
    // Opslag vol of geblokkeerd: de editor werkt dan gewoon zonder automatisch bewaren.
  }
}

/** Eerder bewaarde tekeningen gebruikten de kleur 'none' in plaats van een aan/uit-vlag. */
function upgrade(f: Folder): void {
  const defaults = newFolder('');
  f.fillOn ??= f.fill !== 'none';
  f.strokeOn ??= f.stroke !== 'none';
  if (f.fill === 'none') f.fill = defaults.fill;
  if (f.stroke === 'none') f.stroke = defaults.stroke;
  f.children.forEach(upgrade);
}

function load(): Doc | null {
  const validFolder = (f: Folder): boolean =>
    typeof f.id === 'string' && typeof f.name === 'string' && typeof f.attrs === 'object' &&
    f.cmds.every((c) => PARAMS[c.type].length === c.v.length && c.v.every(Number.isFinite)) &&
    f.children.every(validFolder);
  try {
    const doc = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Doc | null;
    if (!doc || !(doc.width > 0 && doc.height > 0) || !doc.folders.length || !doc.folders.every(validFolder)) return null;
    doc.folders.forEach(upgrade);
    doc.frame ??= defaultFrame(doc);
    doc.background ??= null;
    return doc;
  } catch {
    return null;
  }
}
