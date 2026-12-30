import { locate, newDoc, newFolder, PARAMS, type Cmd, type CmdType, type Doc, type Folder } from './model.js';
import { createCmd, resolve, type Pt } from './path.js';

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
  /** Het geselecteerde commando volgt de muis totdat er geklikt wordt. */
  placing = false;

  private listeners: ((c: Change) => void)[] = [];
  private history: string[];
  private pos = 0;
  private selBeforePlacing = -1;

  constructor() {
    this.doc = load() ?? newDoc();
    this.folderId = this.doc.folders[0].id;
    this.sel = this.folder.cmds.length - 1;
    this.history = [JSON.stringify(this.doc)];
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
    if (this.cancelPlacing()) return;
    const json = this.history[this.pos + delta];
    if (json === undefined) return;
    this.pos += delta;
    this.doc = JSON.parse(json) as Doc;
    save(json);
    this.folderId = this.folder.id;
    this.sel = Math.min(this.sel, this.folder.cmds.length - 1);
    this.emit('all');
  }

  // --- commando's ---------------------------------------------------------

  select(index: number): void {
    if (this.placing) {
      if (index === this.sel) return this.finishPlacing();
      if (index > this.sel) index--;
      this.cancelPlacing();
    }
    if (index === this.sel) return;
    this.sel = index;
    this.emit('sel');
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

  cancelPlacing(): boolean {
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
    cmds.splice(this.sel, 1);
    if (this.sel === 0) {
      // Zorg dat het pad geldig blijft: het nieuwe eerste commando wordt een M.
      while (cmds[0]?.type === 'Z') {
        cmds.shift();
        ends.shift();
      }
      if (cmds[0] && cmds[0].type !== 'M') cmds[0] = { type: 'M', v: [ends[1].x, ends[1].y] };
    }
    this.sel = Math.min(Math.max(this.sel - 1, 0), cmds.length - 1);
    this.commit();
  }

  // --- mappen -------------------------------------------------------------

  selectFolder(id: string): void {
    this.cancelPlacing();
    if (id === this.folderId) return;
    this.folderId = id;
    this.sel = this.folder.cmds.length - 1;
    this.emit('all');
  }

  addFolder(inside: boolean): void {
    this.cancelPlacing();
    const here = locate(this.doc.folders, this.folderId)!;
    const source = here.folder;
    let n = 1;
    const names = new Set<string>();
    const collect = (list: Folder[]): void => list.forEach((f) => (names.add(f.name), collect(f.children)));
    collect(this.doc.folders);
    while (names.has(`Map ${n}`)) n++;
    const f = newFolder(`Map ${n}`);
    f.fill = source.fill;
    f.fillOn = source.fillOn;
    f.stroke = source.stroke;
    f.strokeOn = source.strokeOn;
    f.strokeWidth = source.strokeWidth;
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
    return doc;
  } catch {
    return null;
  }
}
