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

/** De lijst met path-commando's van de huidige map. */
export class CommandPanel {
  private root = byId<HTMLElement>('commands');

  constructor(private store: Store, private openMenu: OpenMenu, onHover: (index: number) => void) {
    this.root.onpointerover = (e) => {
      const row = (e.target as Element).closest('.cmd');
      onHover(row ? [...this.root.children].indexOf(row) : -1);
    };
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
    this.root.replaceChildren(...cmds.map((_, i) => this.row(i)));
    if (!cmds.length) {
      this.root.append(h('p', { className: 'empty' }, 'Nog geen commando’s. Druk op M of klik rechts om te beginnen.'));
    }
    this.root.scrollTop = top;
    this.highlight();
  }

  private row(i: number): HTMLElement {
    const { store } = this;
    const cmd = store.folder.cmds[i];
    const row = h('div', { className: 'cmd' }, h('span', { className: 'type' }, cmd.type));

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
    row.onpointerdown = () => store.select(i);
    return row;
  }

  /** Werkt de getallen bij zonder de lijst (en dus de focus) te verliezen. */
  private refresh(): void {
    this.store.folder.cmds.forEach((cmd, i) => {
      this.root.children[i]?.querySelectorAll<HTMLElement>('.val').forEach((el, k) => {
        const text = String(cmd.v[k]);
        if (el instanceof HTMLInputElement) {
          if (el !== document.activeElement && el.value !== text) el.value = text;
        } else if (el.textContent !== text) el.textContent = text;
      });
    });
  }

  private highlight(): void {
    const rows = this.root.querySelectorAll('.cmd');
    rows.forEach((row, i) => row.classList.toggle('selected', i === this.store.sel));
    rows[this.store.sel]?.scrollIntoView({ block: 'nearest' });
  }
}
