import { byId, h } from './dom.js';
import { PARAMS, type Folder } from './model.js';
import type { Store } from './store.js';

type OpenMenu = (x: number, y: number) => void;

/** Klein voorbeeld van de stijl van een map: vulling binnenin, lijn als rand. */
function paintSwatch(el: HTMLElement, f: Folder): void {
  el.style.background = f.fillOn ? f.fill : 'transparent';
  el.style.borderColor = f.strokeOn ? f.stroke : 'transparent';
  el.title = `Vulling: ${f.fillOn ? f.fill : 'uit'} · Lijn: ${f.strokeOn ? `${f.stroke}, dikte ${f.strokeWidth}` : 'uit'}`;
}

/** De mappenstructuur. */
export class TreePanel {
  private root = byId<HTMLElement>('tree');
  private dragged: string | null = null;

  constructor(private store: Store) {
    store.on((c) => {
      if (c === 'all') this.render();
      else if (c === 'geom') this.refreshSwatch();
    });
    this.render();
  }

  private render(): void {
    const top = this.root.scrollTop;
    this.root.replaceChildren(...this.rows(this.store.doc.folders, 0));
    this.root.scrollTop = top;
  }

  private refreshSwatch(): void {
    const swatch = this.root.querySelector<HTMLElement>('.folder.selected .swatch');
    if (swatch) paintSwatch(swatch, this.store.folder);
  }

  private rows(list: Folder[], depth: number): HTMLElement[] {
    return list.flatMap((f) => [this.row(f, depth), ...(f.open ? this.rows(f.children, depth + 1) : [])]);
  }

  private row(f: Folder, depth: number): HTMLElement {
    const { store } = this;
    const row = h('div', { className: 'folder', draggable: true });
    row.classList.toggle('selected', f.id === store.folder.id);
    row.classList.toggle('hidden-folder', !f.visible);
    row.style.paddingLeft = `${4 + depth * 14}px`;

    const toggle = (key: 'open' | 'visible') => (e: Event): void => {
      e.stopPropagation();
      store.cancelPlacing();
      f[key] = !f[key];
      store.commit();
    };
    const name = h('span', { className: 'name', title: 'Dubbelklik om te hernoemen' }, f.name);
    const swatch = h('span', { className: 'swatch' });
    paintSwatch(swatch, f);
    row.append(
      h('button', {
        type: 'button',
        className: 'caret',
        textContent: f.children.length ? (f.open ? '▾' : '▸') : '',
        title: 'In-/uitklappen',
        disabled: !f.children.length,
        onclick: toggle('open'),
      }),
      h('span', { className: 'icon' }),
      name,
      swatch,
      h('span', { className: 'count', title: "Aantal commando's" }, String(f.cmds.length || '')),
      h('button', {
        type: 'button',
        className: 'eye',
        textContent: f.visible ? '●' : '○',
        title: f.visible ? 'Verbergen' : 'Tonen',
        onclick: toggle('visible'),
      }),
    );

    row.onclick = () => store.selectFolder(f.id);
    // De eerste klik bouwt de lijst opnieuw op; zoek de rij daarom via het dubbelklik-doel.
    row.ondblclick = (e) => {
      if (!(e.target as HTMLElement).closest('button')) this.rename(f, name);
    };

    row.ondragstart = (e) => {
      this.dragged = f.id;
      e.dataTransfer?.setData('text/plain', f.name);
    };
    row.ondragend = () => (this.dragged = null);
    const zone = (e: DragEvent): 'before' | 'inside' | 'after' => {
      const box = row.getBoundingClientRect();
      const t = (e.clientY - box.top) / box.height;
      return t < 0.25 ? 'before' : t > 0.75 ? 'after' : 'inside';
    };
    row.ondragover = (e) => {
      if (!this.dragged) return;
      e.preventDefault();
      row.dataset.drop = zone(e);
    };
    row.ondragleave = () => delete row.dataset.drop;
    row.ondrop = (e) => {
      e.preventDefault();
      delete row.dataset.drop;
      if (this.dragged) store.moveFolder(this.dragged, f.id, zone(e));
      this.dragged = null;
    };
    return row;
  }

  private rename(f: Folder, name: HTMLElement): void {
    const input = h('input', { className: 'rename', value: f.name });
    let done = false;
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      if (keep && input.value.trim()) f.name = input.value.trim();
      this.store.commit();
    };
    input.onblur = () => finish(true);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    };
    name.closest<HTMLElement>('.folder')!.draggable = false;
    name.replaceWith(input);
    input.focus();
    input.select();
  }
}

/** Hoogte van een regel in pixels; gelijk aan .cmd in style.css. */
const ROW = 24;
/** Aantal regels dat boven en onder het zichtbare deel alvast klaarstaat. */
const SPARE = 40;

/** De lijst met path-commando's van de huidige map. Alleen regels in en rond het zichtbare deel bestaan echt. */
export class CommandPanel {
  private root = byId<HTMLElement>('commands');
  private list = h('div', { className: 'list' });
  private rows = new Map<number, HTMLElement>();

  constructor(private store: Store, private openMenu: OpenMenu, onHover: (index: number) => void) {
    this.root.onpointerover = (e) => {
      const row = (e.target as Element).closest('.cmd');
      onHover(row instanceof HTMLElement ? Number(row.dataset.row) : -1);
    };
    // Met Ctrl of Shift gaat een klik over de selectie, niet over de knop of het veld eronder.
    for (const type of ['mousedown', 'click'] as const) {
      this.root.addEventListener(type, (e) => {
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
      }, true);
    }
    this.root.onscroll = () => this.fill();
    new ResizeObserver(() => this.fill()).observe(this.root);
    this.root.onpointerleave = () => onHover(-1);
    store.on((c) => {
      if (c === 'all') this.render();
      else if (c === 'geom') this.refresh();
      else this.highlight();
    });
    this.root.oncontextmenu = (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY);
    };
    this.render();
  }

  private render(): void {
    const { cmds } = this.store.folder;
    const top = this.root.scrollTop;
    this.rows.clear();
    this.list.replaceChildren();
    this.list.style.height = `${cmds.length * ROW}px`;
    this.root.replaceChildren(this.list);
    if (!cmds.length) {
      this.root.append(h('p', { className: 'empty' }, 'Nog geen commando’s. Druk op M of klik rechts om te beginnen.'));
    }
    this.root.scrollTop = top;
    this.highlight();
  }

  /** Maakt de regels die in beeld komen en ruimt de rest op. */
  private fill(): void {
    const { scrollTop, clientHeight } = this.root;
    const from = Math.max(0, Math.floor(scrollTop / ROW) - SPARE);
    const to = Math.min(this.store.folder.cmds.length, Math.ceil((scrollTop + clientHeight) / ROW) + SPARE);
    for (const [i, row] of this.rows) {
      // Een regel waarin getypt wordt blijft bestaan, ook als hij uit beeld schuift.
      if ((i >= from && i < to) || row.contains(document.activeElement)) continue;
      row.remove();
      this.rows.delete(i);
    }
    let after = [...this.rows].filter(([i]) => i >= to).sort(([a], [b]) => a - b)[0]?.[1] ?? null;
    for (let i = to - 1; i >= from; i--) {
      let row = this.rows.get(i);
      if (!row) {
        row = this.row(i);
        row.dataset.row = String(i);
        row.style.top = `${i * ROW}px`;
        this.mark(row, i);
        this.rows.set(i, row);
        this.list.insertBefore(row, after);
      }
      after = row;
    }
  }

  private mark(row: HTMLElement, i: number): void {
    row.classList.toggle('selected', i === this.store.sel);
    row.classList.toggle('marked', this.store.marked.has(i));
  }

  private row(i: number): HTMLElement {
    const { store } = this;
    const cmd = store.folder.cmds[i];
    const row = h('div', { className: 'cmd' }, h('span', {
      className: 'type',
      title: 'Dubbelklik: aansluitende segmenten selecteren · Ctrl+klik: erbij of eraf · Shift+klik: reeks',
    }, cmd.type));

    PARAMS[cmd.type].forEach((param, k) => {
      if (param === 'large-arc' || param === 'sweep') {
        const flag = h('button', {
          type: 'button',
          className: 'val flag',
          title: `${param} (klik om te wisselen)`,
          textContent: String(cmd.v[k]),
          onclick: () => {
            const c = store.folder.cmds[i];
            if (!c) return;
            c.v[k] = c.v[k] ? 0 : 1;
            store.commit('geom');
          },
        });
        row.append(flag);
        return;
      }
      const input = h('input', { className: 'val', title: param, value: String(cmd.v[k]), inputMode: 'decimal' });
      input.setAttribute('aria-label', `${cmd.type} ${param}`);
      input.onfocus = () => {
        store.select(i);
        input.select();
      };
      input.oninput = () => {
        const text = input.value.trim().replace(',', '.');
        const n = Number(text);
        const valid = text !== '' && Number.isFinite(n);
        input.classList.toggle('invalid', !valid);
        if (!valid) return;
        store.folder.cmds[i].v[k] = param === 'rx' || param === 'ry' ? Math.abs(n) : n;
        store.emit('geom');
      };
      input.onblur = () => {
        input.classList.remove('invalid');
        // Alleen vastleggen als deze regel nog bestaat (niet na een volledige herbouw).
        if (input.isConnected) store.commit('geom');
      };
      row.append(input);
    });

    row.append(
      h('button', {
        type: 'button',
        className: 'more',
        textContent: '⋯',
        title: 'Commando invoegen of verwijderen',
        onclick: (e) => this.openMenu(e.clientX, e.clientY),
      }),
    );
    row.onpointerdown = (e) => {
      const toggle = e.ctrlKey || e.metaKey;
      if (e.button === 2 && store.marked.has(i)) return; // het contextmenu geldt voor de hele selectie
      if (toggle || e.shiftKey) (document.activeElement as HTMLElement | null)?.blur?.();
      if (toggle) store.toggleMark(i);
      else if (e.shiftKey) store.markRange(i);
      else if (!(e.target as Element).closest('.more') || !store.marked.has(i)) store.select(i);
    };
    row.ondblclick = (e) => {
      if (!(e.target as Element).closest('input, button')) store.markSubpath(i, e.ctrlKey || e.metaKey);
    };
    return row;
  }

  /** Werkt de getallen bij zonder de lijst (en dus de focus) te verliezen. */
  private refresh(): void {
    const { cmds } = this.store.folder;
    this.rows.forEach((row, i) => {
      const cmd = cmds[i];
      row.querySelectorAll<HTMLElement>('.val').forEach((el, k) => {
        const text = String(cmd.v[k]);
        if (el instanceof HTMLInputElement) {
          if (el !== document.activeElement && el.value !== text) el.value = text;
        } else if (el.textContent !== text) el.textContent = text;
      });
    });
  }

  private highlight(): void {
    const { root } = this;
    const { sel } = this.store;
    if (sel >= 0) {
      const top = this.list.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop + sel * ROW;
      if (top < root.scrollTop) root.scrollTop = top;
      else if (top + ROW > root.scrollTop + root.clientHeight) root.scrollTop = top + ROW - root.clientHeight;
    }
    this.fill();
    this.rows.forEach((row, i) => this.mark(row, i));
  }
}
