import { byId, setAttrs, svg } from './dom.js';
import type { Chain } from './chain.js';
import { imageUrl } from './images.js';
import type { Background, Cmd, Folder, Rect } from './model.js';
import { arcAnchor, handles, moveHandle, resolve, round, segmentD, toD, type HandleName, type Pt } from './path.js';
import { canSplit, nearestT, pointAt, splitCmd } from './split.js';
import type { Change, Store } from './store.js';
import { pathAttrs } from './svgio.js';
import { apply, IDENTITY, rotation, scaling, translation, type Matrix } from './transform.js';

/** Sleepbeweging aan het kader om de gezamenlijke selectie. */
interface TransformDrag {
  kind: 'transform';
  /** 'move', 'rotate' of een hoek: 'nw', 'ne', 'sw', 'se'. */
  grip: string;
  from: Pt;
  box: Rect;
  original: Cmd[];
  matrix: Matrix;
  angle: number;
  info: string;
  moved: boolean;
}

type Drag =
  | TransformDrag
  | { kind: 'pan'; x: number; y: number; clears: boolean }
  | { kind: 'split' }
  | { kind: 'background'; corner: string; from: Pt; orig: Background; moved: boolean }
  | { kind: 'handle'; name: HandleName; dx: number; dy: number; moved: boolean };

/** Het tekenvel: tekent de paden en verwerkt de muis. */
export class Canvas {
  snap = false;
  private view = { x: 0, y: 0, scale: 10 };
  private drag: Drag | null = null;
  private mouse: Pt | null = null;
  private paths = new Map<string, SVGPathElement>();

  private stage = byId<SVGSVGElement>('stage');
  private status = byId<HTMLElement>('status');
  private page = svg('rect', { class: 'page' });
  private pattern = svg('pattern', { id: 'grid', patternUnits: 'userSpaceOnUse' });
  private gridLine = svg('path', { class: 'grid-line' });
  private grid = svg('rect', { fill: 'url(#grid)', 'pointer-events': 'none' });
  private background = svg('image', { class: 'background', preserveAspectRatio: 'none' });
  private frame = svg('rect', { class: 'frame' });
  private art = svg('g');
  private hoverLayer = svg('g', { 'pointer-events': 'none' });
  private overlay = svg('g');
  /** Commando dat in de lijst onder de muis ligt, of -1. */
  private hovered = -1;
  /** Vorige muisklik, om een dubbelklik te herkennen; null als die klik iets plaatste. */
  private lastDown: (Pt & { time: number }) | null = null;

  constructor(private store: Store) {
    this.pattern.append(this.gridLine);
    const defs = svg('defs');
    defs.append(this.pattern);
    this.stage.append(defs, this.page, this.background, this.grid, this.art, this.frame, this.hoverLayer, this.overlay);

    this.stage.addEventListener('pointerdown', (e) => this.down(e));
    this.stage.addEventListener('pointermove', (e) => this.move(e));
    this.stage.addEventListener('pointerup', () => this.up(true));
    this.stage.addEventListener('pointercancel', () => this.up(false));
    this.stage.addEventListener('pointerleave', () => (this.mouse = null));
    this.stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 30 : 1;
      this.zoom(Math.exp(-e.deltaY * unit * 0.0015), this.local(e));
    }, { passive: false });

    store.on((c) => this.render(c));
    this.fit();
  }

  /** Aantal decimalen dat bij dit zoomniveau zinvol is. */
  get decimals(): number {
    return Math.min(4, Math.max(0, Math.floor(Math.log10(this.view.scale))));
  }

  /** Extra nauwkeurig, zodat de twee delen de oorspronkelijke lijn blijven volgen. */
  get splitDecimals(): number {
    return Math.min(4, this.decimals + 2);
  }

  /** Muispositie in tekeningcoördinaten, of null als de muis niet boven het vel is. */
  get mousePoint(): Pt | null {
    return this.mouse && this.snapped(this.toWorld(this.mouse));
  }

  fit(): void {
    const { doc } = this.store;
    const { width, height } = this.stage.getBoundingClientRect();
    const scale = Math.max(0.01, Math.min((width - 80) / doc.width, (height - 80) / doc.height));
    this.view = {
      scale,
      x: (width - doc.width * scale) / 2 - doc.x * scale,
      y: (height - doc.height * scale) / 2 - doc.y * scale,
    };
    this.render('all');
  }

  zoom(factor: number, around?: Pt): void {
    const box = this.stage.getBoundingClientRect();
    const p = around ?? { x: box.width / 2, y: box.height / 2 };
    const scale = Math.min(5000, Math.max(0.01, this.view.scale * factor));
    const w = this.toWorld(p);
    this.view = { scale, x: p.x - w.x * scale, y: p.y - w.y * scale };
    this.render('sel');
  }

  // --- coördinaten --------------------------------------------------------

  private local(e: MouseEvent): Pt {
    const box = this.stage.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }

  private toWorld(p: Pt): Pt {
    return { x: (p.x - this.view.x) / this.view.scale, y: (p.y - this.view.y) / this.view.scale };
  }

  private toScreen(p: Pt): Pt {
    return { x: p.x * this.view.scale + this.view.x, y: p.y * this.view.scale + this.view.y };
  }

  private get gridStep(): number {
    return 10 ** Math.max(0, Math.ceil(Math.log10(6 / this.view.scale)));
  }

  private snapped(p: Pt): Pt {
    const step = this.gridStep;
    const f = this.snap
      ? (n: number): number => Math.round(n / step) * step + 0
      : (n: number): number => round(n, this.decimals);
    return { x: f(p.x), y: f(p.y) };
  }

  // --- muis ---------------------------------------------------------------

  private down(e: PointerEvent): void {
    if (e.button > 1 || this.drag) return;
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const p = (this.mouse = this.local(e));
    const { store } = this;
    const last = this.lastDown;
    this.lastDown = null;

    const near = store.chain && e.button === 0 ? this.nearestNode(p) : -1;
    if (near >= 0) {
      store.pick(near);
      return;
    }

    if (store.placing && e.button === 0) {
      store.placeAt(this.mousePoint!, this.decimals);
      store.finishPlacing();
      return;
    }

    if (store.splitting !== null && e.button === 0) {
      // Pas bij loslaten wordt er geknipt, zodat klikken en slepen allebei werken.
      this.drag = { kind: 'split' };
      this.slideSplit(p);
      this.stage.setPointerCapture(e.pointerId);
      return;
    }

    const target = e.target as SVGElement;
    const { handle, index, folder, corner, grip } = target.dataset;
    const { background } = store.doc;
    if (store.chain) {
      this.startPan(e, p);
      return;
    }
    // Zelf herkennen: de browser meldt geen dubbelklik als het aangeklikte element intussen opnieuw getekend is.
    const double = last && e.timeStamp - last.time < 400 && Math.hypot(p.x - last.x, p.y - last.y) < 5;
    if (e.button === 0) this.lastDown = { ...p, time: e.timeStamp };
    if (e.button === 0 && double && (!grip || grip === 'move')) {
      const hit = this.nearestSegment(p);
      if (hit >= 0) {
        this.stage.setPointerCapture(e.pointerId);
        store.markSubpath(hit, e.ctrlKey || e.metaKey);
        return;
      }
    }
    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
      const hit = handle && index ? Number(index) : this.nearestSegment(p);
      if (hit >= 0) {
        this.stage.setPointerCapture(e.pointerId);
        store.toggleMark(hit);
        return;
      }
    }
    if (e.button === 0 && grip) {
      this.drag = {
        kind: 'transform', grip, from: this.toWorld(p), box: this.markedBox(), original: store.folder.cmds,
        matrix: IDENTITY, angle: 0, info: '', moved: false,
      };
    } else if (e.button === 0 && background && (corner || target === this.background)) {
      this.drag = { kind: 'background', corner: corner ?? '', from: this.toWorld(p), orig: { ...background }, moved: false };
    } else if (e.button === 0 && handle && index) {
      store.select(Number(index));
      const at = this.toScreen(handles(store.cmd!, resolve(store.folder.cmds)[store.sel])[handle as HandleName]!);
      this.drag = { kind: 'handle', name: handle as HandleName, dx: at.x - p.x, dy: at.y - p.y, moved: false };
    } else if (e.button === 0 && folder && folder !== store.folderId) {
      store.selectFolder(folder);
      return;
    } else {
      this.startPan(e, p);
      return;
    }
    this.stage.setPointerCapture(e.pointerId);
  }

  private startPan(e: PointerEvent, p: Pt): void {
    this.drag = { kind: 'pan', x: p.x, y: p.y, clears: e.button === 0 && !e.ctrlKey && !e.metaKey };
    this.stage.classList.add('panning');
    this.stage.setPointerCapture(e.pointerId);
  }

  /** Dichtstbijzijnde kiesbare punt binnen 12 pixels, of -1. */
  private nearestNode(p: Pt): number {
    let best = -1;
    let min = 12;
    this.store.chain?.nodes.forEach((n, i) => {
      const q = this.toScreen(n);
      const distance = Math.hypot(q.x - p.x, q.y - p.y);
      if (distance < min) {
        min = distance;
        best = i;
      }
    });
    return best;
  }

  /** Segment van de huidige map binnen 8 pixels van de muis, of -1. */
  private nearestSegment(p: Pt): number {
    const { cmds } = this.store.folder;
    if (!this.store.folder.visible) return -1;
    const at = this.toWorld(p);
    let best = -1;
    let min = 8 / this.view.scale;
    resolve(cmds).forEach((seg, i) => {
      if (cmds[i].type !== 'A') {
        // Een lijn of curve ligt altijd binnen haar punten; ver weg hoeft dus niet nagerekend te worden.
        const points = [seg.start, seg.c1, seg.c2, seg.end].filter((q) => q !== undefined);
        const xs = points.map((q) => q.x);
        const ys = points.map((q) => q.y);
        if (at.x < Math.min(...xs) - min || at.x > Math.max(...xs) + min || at.y < Math.min(...ys) - min || at.y > Math.max(...ys) + min) return;
      }
      if (!canSplit(cmds[i], seg)) return; // zonder lengte valt er niets aan te klikken
      const q = pointAt(cmds[i], seg, nearestT(cmds[i], seg, at));
      const distance = Math.hypot(q.x - at.x, q.y - at.y);
      if (distance < min) {
        min = distance;
        best = i;
      }
    });
    return best;
  }

  /** Is er een sleepbeweging aan de gezamenlijke selectie bezig? */
  get transforming(): boolean {
    return this.drag?.kind === 'transform';
  }

  /** Zet de selectie terug zoals ze was voor het slepen. */
  cancelTransform(): void {
    if (this.drag?.kind !== 'transform') return;
    const { original } = this.drag;
    this.drag = null;
    this.store.folder.cmds = original;
    this.store.emit('all');
  }

  /** Omhullende rechthoek van de gezamenlijke selectie, in tekeningcoördinaten. */
  private markedBox(): Rect {
    const { folder, marked } = this.store;
    const segs = resolve(folder.cmds);
    const points = [...marked].flatMap((i) => (folder.cmds[i].type === 'M' ? [segs[i].end] : [segs[i].start, segs[i].end]));
    const d = this.markedD();
    if (d) {
      // De browser kent de precieze omvang van curves en bogen; het element moet daarvoor in de pagina staan.
      const probe = svg('path', { d });
      this.overlay.append(probe);
      const { x, y, width, height } = probe.getBBox();
      probe.remove();
      points.push({ x, y }, { x: x + width, y: y + height });
    }
    const xs = points.map((q) => round(q.x, 4));
    const ys = points.map((q) => round(q.y, 4));
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }

  private markedD(): string {
    const { folder, marked } = this.store;
    const segs = resolve(folder.cmds);
    return [...marked].map((i) => segmentD(folder.cmds[i], segs[i])).join(' ');
  }

  /** Verplaatst, schaalt of draait de gezamenlijke selectie naar de muis. */
  private dragTransform(drag: TransformDrag, to: Pt, shift: boolean): void {
    const { box, from, grip } = drag;
    const delta = { x: to.x - from.x, y: to.y - from.y };
    if (grip === 'move') {
      // Met snap valt de linkerbovenhoek van het kader op het raster.
      const p = this.snapped(this.snap ? { x: box.x + delta.x, y: box.y + delta.y } : delta);
      const x = round(this.snap ? p.x - box.x : p.x, 4);
      const y = round(this.snap ? p.y - box.y : p.y, 4);
      drag.matrix = translation(x, y);
      drag.info = `Verplaatst: ${x}, ${y}`;
    } else if (grip === 'rotate') {
      const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const angle = (q: Pt): number => (Math.atan2(q.y - center.y, q.x - center.x) * 180) / Math.PI;
      const turned = angle(to) - angle(from);
      const degrees = shift ? Math.round(turned / 15) * 15 : round(turned, 1);
      drag.angle = degrees - 360 * Math.round(degrees / 360);
      drag.matrix = rotation(drag.angle, center);
      drag.info = `Gedraaid: ${round(drag.angle, 1)}°`;
    } else {
      // De hoek ertegenover blijft staan.
      const west = grip.endsWith('w');
      const north = grip.startsWith('n');
      const anchor = { x: box.x + (west ? box.width : 0), y: box.y + (north ? box.height : 0) };
      const corner = { x: box.x + (west ? 0 : box.width), y: box.y + (north ? 0 : box.height) };
      const p = this.snapped({ x: corner.x + delta.x, y: corner.y + delta.y });
      const w = corner.x - anchor.x;
      const h = corner.y - anchor.y;
      const dx = p.x - anchor.x;
      const dy = p.y - anchor.y;
      const min = 0.01;
      let sx = w ? Math.max(min, dx / w) : 1;
      let sy = h ? Math.max(min, dy / h) : 1;
      if (!shift && (w || h)) sx = sy = Math.max(min, (dx * w + dy * h) / (w * w + h * h));
      drag.matrix = scaling(sx, sy, anchor);
      const percent = (n: number): string => `${round(n * 100, 1)}%`;
      drag.info = `Grootte: ${sx === sy ? percent(sx) : `${percent(sx)} × ${percent(sy)}`}`;
    }
    this.store.transform(drag.original, drag.matrix, this.splitDecimals);
  }

  private move(e: PointerEvent): void {
    const p = (this.mouse = this.local(e));
    const { store, drag } = this;
    if (drag?.kind === 'pan') {
      drag.clears = false;
      this.view.x += p.x - drag.x;
      this.view.y += p.y - drag.y;
      drag.x = p.x;
      drag.y = p.y;
      this.render('sel');
    } else if (drag?.kind === 'background') {
      drag.moved = true;
      this.moveBackground(drag.orig, drag.corner, drag.from, this.toWorld(p), e.shiftKey);
      store.emit('geom');
    } else if (drag?.kind === 'transform') {
      drag.moved = true;
      this.dragTransform(drag, this.toWorld(p), e.shiftKey);
    } else if (drag?.kind === 'handle' && store.cmd) {
      drag.moved = true;
      const to = this.snapped(this.toWorld({ x: p.x + drag.dx, y: p.y + drag.dy }));
      moveHandle(store.cmd, resolve(store.folder.cmds)[store.sel], drag.name, to, this.decimals);
      store.emit('geom');
    } else if (store.splitting !== null) {
      this.slideSplit(p);
    } else if (store.placing) {
      store.placeAt(this.mousePoint!, this.decimals);
    }
    this.renderStatus();
  }

  /** Verplaatst de achtergrond, of schaalt hem vanaf een hoek ('nw', 'ne', 'sw' of 'se'). */
  private moveBackground(orig: Background, corner: string, from: Pt, to: Pt, free: boolean): void {
    const bg = this.store.doc.background;
    if (!bg) return;
    if (!corner) {
      Object.assign(bg, this.snapped({ x: orig.x + to.x - from.x, y: orig.y + to.y - from.y }));
      return;
    }
    const west = corner.endsWith('w');
    const north = corner.startsWith('n');
    const right = orig.x + orig.width;
    const bottom = orig.y + orig.height;
    // Nieuwe plek van de gesleepte hoek; de hoek ertegenover blijft staan.
    const p = this.snapped({
      x: (west ? orig.x : right) + to.x - from.x,
      y: (north ? orig.y : bottom) + to.y - from.y,
    });
    const min = 10 / this.view.scale;
    let width = Math.max(min, west ? right - p.x : p.x - orig.x);
    let height = Math.max(min, north ? bottom - p.y : p.y - orig.y);
    if (!free) {
      const factor = Math.max(width / orig.width, height / orig.height);
      width = orig.width * factor;
      height = orig.height * factor;
    }
    bg.width = round(width, 4);
    bg.height = round(height, 4);
    bg.x = round(west ? right - width : orig.x, 4);
    bg.y = round(north ? bottom - height : orig.y, 4);
  }

  /** Schuift het knippunt naar de plek op het segment die het dichtst bij de muis ligt. */
  private slideSplit(p: Pt): void {
    const { store } = this;
    if (store.cmd) store.slideSplit(nearestT(store.cmd, resolve(store.folder.cmds)[store.sel], this.toWorld(p)));
  }

  private up(completed: boolean): void {
    const { drag } = this;
    this.drag = null;
    this.stage.classList.remove('panning');
    if (drag?.kind === 'split') {
      if (completed) this.store.finishSplit(this.splitDecimals);
    } else if (drag?.kind === 'pan') {
      // Een klik naast de selectie, zonder te slepen, heft haar op.
      if (drag.clears && completed) this.store.clearMarks();
    } else if (drag?.moved) this.store.commit('geom');
  }

  // --- tekenen ------------------------------------------------------------

  private render(change: Change): void {
    const { doc, folder } = this.store;
    if (change === 'all') {
      this.paths.clear();
      this.art.replaceChildren(...doc.folders.map((f) => this.build(f)));
    } else if (change === 'geom') {
      const path = this.paths.get(folder.id);
      if (path) setAttrs(path, pathAttrs(folder));
    }
    this.renderView();
    this.renderOverlay();
    this.renderStatus();
  }

  private build(f: Folder): SVGGElement {
    const g = svg('g');
    if (!f.visible) g.setAttribute('display', 'none');
    const path = svg('path', pathAttrs(f));
    path.dataset.folder = f.id;
    this.paths.set(f.id, path);
    g.append(path, ...f.children.map((c) => this.build(c)));
    return g;
  }

  private renderView(): void {
    const { doc } = this.store;
    const { x, y, scale } = this.view;
    const origin = this.toScreen(doc);
    const rect = { x: origin.x, y: origin.y, width: doc.width * scale, height: doc.height * scale };
    setAttrs(this.page, rect);
    setAttrs(this.grid, rect);
    const { frame, background: bg } = doc;
    const at = this.toScreen(frame);
    setAttrs(this.frame, {
      x: at.x, y: at.y, width: frame.width * scale, height: frame.height * scale,
      display: frame.on ? 'inline' : 'none',
    });
    const url = bg?.visible ? imageUrl(bg.image) : undefined;
    this.background.setAttribute('display', url ? 'inline' : 'none');
    if (bg && url) {
      const pos = this.toScreen(bg);
      if (this.background.getAttribute('href') !== url) this.background.setAttribute('href', url);
      setAttrs(this.background, {
        x: pos.x, y: pos.y, width: bg.width * scale, height: bg.height * scale, opacity: bg.opacity,
        'pointer-events': bg.locked ? 'none' : 'all',
      });
    }
    const step = this.gridStep * scale;
    setAttrs(this.pattern, { x, y, width: step, height: step });
    setAttrs(this.gridLine, { d: `M${step} 0H0V${step}` });
    this.art.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
  }

  /** Laat het segment van dit commando oplichten; -1 zet het uit. */
  hover(index: number): void {
    if (index === this.hovered) return;
    this.hovered = index;
    this.renderHover();
  }

  private renderHover(): void {
    this.hoverLayer.replaceChildren();
    const { cmds } = this.store.folder;
    const cmd = cmds[this.hovered];
    if (!cmd) return;
    const seg = resolve(cmds)[this.hovered];
    const { start, end } = seg;
    const isPoint = cmd.type === 'M' || (cmd.type === 'Z' && start.x === end.x && start.y === end.y);
    if (isPoint) {
      // Zonder zichtbare lijn (M, of Z op het startpunt) licht het punt zelf op.
      const p = this.toScreen(end);
      this.hoverLayer.append(svg('circle', { cx: p.x, cy: p.y, r: 11, class: 'hover-point' }));
    } else {
      const transform = this.art.getAttribute('transform')!;
      this.hoverLayer.append(svg('path', { d: segmentD(cmd, seg), class: 'hover-segment', transform }));
    }
  }

  private renderOverlay(): void {
    this.renderHover();
    const { folder, sel, placing, splitting } = this.store;
    this.stage.classList.toggle('placing', placing || splitting !== null);
    this.overlay.replaceChildren();
    if (this.store.chain) {
      this.renderChain(this.store.chain);
      return;
    }
    const segs = resolve(folder.cmds);
    this.renderBackgroundHandles();
    if (this.store.marked.size) {
      this.renderMarked();
      return;
    }

    const point = (i: number, name: HandleName, at: Pt, cls: string): void => {
      const p = this.toScreen(at);
      const size = i === sel && name === 'end' ? 11 : 7;
      const el = name === 'end'
        ? svg('rect', { x: p.x - size / 2, y: p.y - size / 2, width: size, height: size })
        : svg('circle', { cx: p.x, cy: p.y, r: 4.5 });
      el.setAttribute('class', cls);
      el.dataset.handle = name;
      el.dataset.index = String(i);
      this.overlay.append(el);
    };
    const line = (a: Pt, b: Pt): void => {
      const p = this.toScreen(a);
      const q = this.toScreen(b);
      this.overlay.append(svg('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: 'arm' }));
    };

    folder.cmds.forEach((cmd, i) => {
      if (i !== sel && cmd.type !== 'Z') point(i, 'end', segs[i].end, 'point');
    });

    const cmd = folder.cmds[sel];
    if (!cmd) return;
    const seg = segs[sel];
    this.overlay.prepend(
      svg('path', {
        d: segmentD(cmd, seg),
        class: 'segment',
        transform: this.art.getAttribute('transform')!,
      }),
    );
    if (splitting !== null) {
      const p = this.toScreen(pointAt(cmd, seg, splitting));
      const [first] = splitCmd(cmd, seg, splitting, 4);
      this.overlay.append(
        svg('path', {
          d: `M${seg.start.x} ${seg.start.y} ${toD([first])}`,
          class: 'segment first-part',
          transform: this.art.getAttribute('transform')!,
        }),
        svg('circle', { cx: p.x, cy: p.y, r: 7, class: 'split' }),
      );
      return;
    }
    const own = handles(cmd, seg);
    if (seg.c1) line(seg.start, seg.c1);
    if (seg.c2) line(seg.end, seg.c2);
    else if (seg.c1) line(seg.end, seg.c1);
    if (own.rx) line(arcAnchor(seg), own.rx);
    if (own.ry) line(arcAnchor(seg), own.ry);
    if (seg.c1 && !own.c1) {
      // Gespiegeld punt van S/T: wel zichtbaar, niet te verslepen.
      const p = this.toScreen(seg.c1);
      this.overlay.append(svg('circle', { cx: p.x, cy: p.y, r: 3.5, class: 'ghost' }));
    }
    for (const name of ['end', 'c1', 'c2', 'rx', 'ry'] as const) {
      const at = own[name];
      if (at) point(sel, name, at, name === 'end' ? 'point selected' : 'control');
    }
  }

  /** De gezamenlijke selectie met een kader om haar te verplaatsen, te schalen en te draaien. */
  private renderMarked(): void {
    const { folder, marked } = this.store;
    const drag = this.drag?.kind === 'transform' ? this.drag : null;
    const segs = resolve(folder.cmds);
    this.overlay.append(
      svg('path', { d: this.markedD(), class: 'segment marked', transform: this.art.getAttribute('transform')! }),
    );
    for (const i of marked) {
      const p = this.toScreen(segs[i].end);
      if (folder.cmds[i].type === 'M') this.overlay.append(svg('circle', { cx: p.x, cy: p.y, r: 4, class: 'marked-start' }));
    }

    // Tijdens het slepen beweegt het oorspronkelijke kader mee, zodat het bij draaien scheef staat.
    const box = drag?.box ?? this.markedBox();
    const matrix = drag?.matrix ?? IDENTITY;
    const turn = rotation(drag?.angle ?? 0, { x: 0, y: 0 });
    const place = (fx: number, fy: number, extra = 0): Pt => {
      const p = this.toScreen(apply(matrix, { x: box.x + box.width * fx, y: box.y + box.height * fy }));
      const margin = apply(turn, { x: (fx * 2 - 1) * 10, y: (fy * 2 - 1) * 10 - extra });
      return { x: p.x + margin.x, y: p.y + margin.y };
    };
    const corners = { nw: place(0, 0), ne: place(1, 0), se: place(1, 1), sw: place(0, 1) };
    const outline = svg('polygon', { points: Object.values(corners).map((p) => `${p.x},${p.y}`).join(' '), class: 'box' });
    outline.dataset.grip = 'move';
    const top = place(0.5, 0);
    const knob = place(0.5, 0, 26);
    const rotate = svg('circle', { cx: knob.x, cy: knob.y, r: 7, class: 'box-rotate' });
    rotate.dataset.grip = 'rotate';
    this.overlay.append(outline, svg('line', { x1: top.x, y1: top.y, x2: knob.x, y2: knob.y, class: 'box-arm' }), rotate);
    for (const [name, p] of Object.entries(corners)) {
      const el = svg('rect', { x: p.x - 5, y: p.y - 5, width: 10, height: 10, class: `box-corner ${name}` });
      el.dataset.grip = name;
      this.overlay.append(el);
    }
  }

  /** Toont alle kiesbare punten, het pad tot nu toe en de volgorde. */
  private renderChain(chain: Chain): void {
    const { width, height } = this.stage.getBoundingClientRect();
    this.overlay.append(
      svg('path', { d: toD(chain.toCmds()), class: 'segment chain', transform: this.art.getAttribute('transform')! }),
    );
    const order = new Map<number, number[]>();
    chain.steps.forEach((s, i) => order.set(s.node, [...(order.get(s.node) ?? []), i + 1]));
    chain.nodes.forEach((n, i) => {
      const p = this.toScreen(n);
      if (order.has(i) || p.x < -10 || p.y < -10 || p.x > width + 10 || p.y > height + 10) return;
      this.overlay.append(svg('circle', { cx: p.x, cy: p.y, r: 5, class: 'node' }));
    });
    for (const [i, numbers] of order) {
      const p = this.toScreen(chain.nodes[i]);
      const label = svg('text', { x: p.x, y: p.y, class: 'node-label' });
      label.textContent = numbers.join('·');
      const w = Math.max(18, 8 + 7 * label.textContent.length);
      const last = chain.steps.at(-1)!.node === i;
      this.overlay.append(
        svg('rect', { x: p.x - w / 2, y: p.y - 9, width: w, height: 18, rx: 9, class: last ? 'node picked last' : 'node picked' }),
        label,
      );
    }
  }

  private renderBackgroundHandles(): void {
    const bg = this.store.doc.background;
    if (!bg?.visible || bg.locked || !imageUrl(bg.image)) return;
    const a = this.toScreen(bg);
    const b = this.toScreen({ x: bg.x + bg.width, y: bg.y + bg.height });
    this.overlay.append(svg('rect', { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y, class: 'bg-outline' }));
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const x = corner.endsWith('w') ? a.x : b.x;
      const y = corner.startsWith('n') ? a.y : b.y;
      const el = svg('rect', { x: x - 6, y: y - 6, width: 12, height: 12, class: `bg-corner ${corner}` });
      el.dataset.corner = corner;
      this.overlay.append(el);
    }
  }

  private renderStatus(): void {
    const p = this.mousePoint;
    const { placing, folder, splitting, chain, marked } = this.store;
    const hint = chain
      ? 'Klik de punten op volgorde aan · laatste punt nogmaals = andere verbinding · Enter = overnemen · Esc = annuleren'
      : splitting !== null
      ? `Schuif langs het segment en klik om te splitsen (${Math.round(splitting * 100)}%) · Esc = annuleren`
      : placing
      ? 'Klik om het eindpunt te plaatsen · Esc = annuleren'
      : this.drag?.kind === 'transform' && this.drag.info
      ? `${this.drag.info} · Esc = annuleren`
      : marked.size
      ? `${marked.size} geselecteerd · Hoek = grootte (Shift: vrij) · Rondje = draaien (Shift: per 15°) · Esc = opheffen`
      : folder.cmds.length
        ? 'Kies een regel en druk op M L V H C S Q T A Z, of klik rechts'
        : 'Lege map: druk op M om een pad te beginnen';
    this.status.textContent = `${hint}  |  ${p ? `${p.x}, ${p.y}` : '–'}  |  ${Math.round(this.view.scale * 100)}%`;
  }
}
