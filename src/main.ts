import { Canvas } from './canvas.js';
import { byId } from './dom.js';
import { closeMenu, showMenu } from './menu.js';
import { COMMANDS, newDoc, type CmdType, type Folder } from './model.js';
import { CommandPanel, TreePanel } from './panels.js';
import { Store } from './store.js';
import { exportSvg, importSvg } from './svgio.js';

const store = new Store();
const canvas = new Canvas(store);

const insert = (type: CmdType): void => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  store.insert(type, canvas.mousePoint, canvas.decimals);
};

const openMenu = (x: number, y: number): void => {
  store.cancelPlacing();
  showMenu(x, y, [
    ...COMMANDS.map(({ type, label }) => ({
      key: type,
      label,
      disabled: !store.canInsert(type),
      action: () => insert(type),
    })),
    { key: 'Del', label: 'Commando verwijderen', separator: true, disabled: !store.cmd, action: () => store.removeCmd() },
  ]);
};

new TreePanel(store);
new CommandPanel(store, openMenu);
byId<SVGSVGElement>('stage').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  openMenu(e.clientX, e.clientY);
});

// --- menu bovenaan ----------------------------------------------------------

const fileInput = byId<HTMLInputElement>('file');

function download(): void {
  store.cancelPlacing();
  const url = URL.createObjectURL(new Blob([exportSvg(store.doc)], { type: 'image/svg+xml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tekening.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const actions: Record<string, () => void> = {
  new: () => {
    store.replaceDoc(newDoc());
    canvas.fit();
  },
  open: () => fileInput.click(),
  save: download,
  undo: () => store.step(-1),
  redo: () => store.step(1),
  zoomIn: () => canvas.zoom(1.25),
  zoomOut: () => canvas.zoom(0.8),
  fit: () => canvas.fit(),
  snap: () => {
    canvas.snap = !canvas.snap;
    button('snap').setAttribute('aria-pressed', String(canvas.snap));
  },
  addFolder: () => store.addFolder(false),
  addSubfolder: () => store.addFolder(true),
  removeFolder: () => store.removeFolder(),
};

const button = (action: string): HTMLButtonElement =>
  document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
for (const [name, run] of Object.entries(actions)) button(name).onclick = run;

fileInput.onchange = async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    const { doc, warnings } = importSvg(await file.text());
    store.replaceDoc(doc);
    canvas.fit();
    if (warnings.length) {
      alert(`Alleen paden en groepen worden ondersteund. Genegeerd: ${warnings.join(', ')}.\nDe tekening kan er daardoor anders uitzien.`);
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : 'Het bestand kon niet worden geopend.');
  }
};

// --- eigenschappen van de map en het vel ------------------------------------

const styleTitle = byId<HTMLElement>('style-title');
const fillOn = byId<HTMLInputElement>('fill-on');
const fill = byId<HTMLInputElement>('fill');
const strokeOn = byId<HTMLInputElement>('stroke-on');
const stroke = byId<HTMLInputElement>('stroke');
const strokeWidth = byId<HTMLInputElement>('stroke-width');
const docWidth = byId<HTMLInputElement>('doc-width');
const docHeight = byId<HTMLInputElement>('doc-height');

/** Zet een CSS-kleur om naar #rrggbb, het enige dat een kleurkiezer accepteert. */
const probe = document.createElement('canvas').getContext('2d')!;
function toHex(color: string): string {
  probe.fillStyle = '#000000';
  probe.fillStyle = color;
  const s = String(probe.fillStyle);
  if (s.startsWith('#')) return s;
  const rgb = s.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
  return '#' + rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
}

function showProperties(): void {
  const f = store.folder;
  styleTitle.textContent = `Stijl van ${f.name}`;
  fillOn.checked = f.fillOn;
  fill.value = toHex(f.fill);
  strokeOn.checked = f.strokeOn;
  stroke.value = toHex(f.stroke);
  for (const [el, n] of [[strokeWidth, f.strokeWidth], [docWidth, store.doc.width], [docHeight, store.doc.height]] as const) {
    if (el !== document.activeElement) el.value = String(n);
  }
  button('undo').disabled = !store.canUndo && !store.placing;
  button('redo').disabled = !store.canRedo;
}
store.on(showProperties);
showProperties();

/** Past de stijl van de geselecteerde map aan. */
function setStyle(style: Partial<Pick<Folder, 'fill' | 'fillOn' | 'stroke' | 'strokeOn' | 'strokeWidth'>>): void {
  Object.assign(store.folder, style);
  store.emit('geom');
}
fill.oninput = () => setStyle({ fill: fill.value, fillOn: true });
stroke.oninput = () => setStyle({ stroke: stroke.value, strokeOn: true });
fillOn.oninput = () => setStyle({ fillOn: fillOn.checked });
strokeOn.oninput = () => setStyle({ strokeOn: strokeOn.checked });
strokeWidth.oninput = () => {
  const n = strokeWidth.valueAsNumber;
  if (n >= 0) setStyle({ strokeWidth: n });
};
docWidth.oninput = docHeight.oninput = () => {
  if (docWidth.valueAsNumber > 0) store.doc.width = docWidth.valueAsNumber;
  if (docHeight.valueAsNumber > 0) store.doc.height = docHeight.valueAsNumber;
  store.emit('geom');
};
for (const el of [fill, fillOn, stroke, strokeOn, strokeWidth, docWidth, docHeight]) {
  // Tijdens het plaatsen hoort het zwevende commando nog niet in de geschiedenis.
  el.addEventListener('focus', () => store.cancelPlacing());
  el.addEventListener('change', () => store.commit('geom'));
  el.addEventListener('blur', showProperties);
}

// --- toetsenbord ------------------------------------------------------------

addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  const inValue = target.matches('input.val');
  // Vinkjes en kleurkiezers nemen geen tekst aan en mogen sneltoetsen dus niet blokkeren.
  const inOtherField = target.matches('input:not([type="checkbox"], [type="color"])') && !inValue;
  const key = e.key.toUpperCase();

  if (e.ctrlKey || e.metaKey) {
    if (e.altKey) return;
    const run = { Z: e.shiftKey ? 'redo' : 'undo', Y: 'redo', S: 'save', O: 'open' }[key];
    if (!run || (inOtherField && (key === 'Z' || key === 'Y'))) return;
    e.preventDefault();
    target.blur();
    closeMenu();
    actions[run]();
    return;
  }
  if (inOtherField || e.altKey) return;

  if (e.key === 'Escape') {
    if (!closeMenu() && !store.cancelPlacing()) target.blur();
  } else if (COMMANDS.some((c) => c.type === key)) {
    e.preventDefault();
    if (e.repeat) return;
    closeMenu();
    insert(key as CmdType);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && !inValue) {
    e.preventDefault();
    closeMenu();
    store.removeCmd();
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    if (store.placing) return;
    target.blur();
    const last = store.folder.cmds.length - 1;
    store.select(Math.min(last, Math.max(0, store.sel + (e.key === 'ArrowUp' ? -1 : 1))));
  } else if (e.key === 'Enter' && inValue) {
    target.blur();
  }
});
