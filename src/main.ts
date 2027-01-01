import { Canvas } from './canvas.js';
import { byId } from './dom.js';
import { addImage, restoreImage } from './images.js';
import { closeMenu, showMenu } from './menu.js';
import { COMMANDS, newDoc, type Background, type CmdType, type Folder } from './model.js';
import { CommandPanel, TreePanel } from './panels.js';
import { initSplitter } from './splitter.js';
import { Store } from './store.js';
import { exportSvg, importSvg } from './svgio.js';

initSplitter(); // vóór het tekenvel, zodat dat meteen op de juiste breedte past
const store = new Store();
const canvas = new Canvas(store);

const insert = (type: CmdType): void => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  store.insert(type, canvas.mousePoint, canvas.decimals);
};

/** Via een tijdelijk tekstveld: navigator.clipboard bestaat alleen op https en localhost. */
function copyCmds(): void {
  const field = document.createElement('textarea');
  field.value = store.copyText();
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) alert('De browser kon niet naar het klembord kopiëren.');
}

const openMenu = (x: number, y: number): void => {
  store.cancelPlacing();
  showMenu(x, y, [
    ...COMMANDS.map(({ type, label }) => ({
      key: type,
      label,
      disabled: !store.canInsert(type),
      action: () => insert(type),
    })),
    {
      key: 'Del',
      label: store.marked.size > 1 ? `${store.marked.size} commando’s verwijderen` : 'Commando verwijderen',
      separator: true,
      disabled: !store.cmd,
      action: () => store.removeCmd(),
    },
    { key: 'K', label: 'Segment splitsen (knippen)', disabled: !store.canSplit, action: () => store.startSplit() },
    { key: 'R', label: 'Richting omkeren', disabled: !store.cmd, action: () => store.reverseCmds() },
    { label: 'Kopiëren naar klembord', disabled: !store.hasSegments, action: copyCmds },
    { label: 'Verplaatsen naar map…', disabled: !store.hasSegments, action: () => openTarget('move') },
    { key: '2×', label: 'Aansluitende segmenten selecteren', disabled: !store.cmd, action: () => store.markSubpath(store.sel) },
  ]);
};

new TreePanel(store);
new CommandPanel(store, openMenu, (index) => canvas.hover(index));
byId<SVGSVGElement>('stage').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!store.chain) openMenu(e.clientX, e.clientY);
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

/** Past de achtergrond aan en legt dat vast; het zwevende commando hoort daar niet bij. */
function changeBackground(change: (bg: Background) => void): void {
  store.cancelPlacing();
  if (!store.doc.background) return;
  change(store.doc.background);
  store.commit('geom');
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
  background: () => backgroundInput.click(),
  lockBackground: () => changeBackground((bg) => (bg.locked = !bg.locked)),
  showBackground: () => changeBackground((bg) => (bg.visible = !bg.visible)),
  removeBackground: () => {
    store.cancelPlacing();
    store.doc.background = null;
    store.commit('geom');
  },
  paste: () => openPaste(),
  pick: () => (store.chain ? store.cancelPlacing() : store.startPicking()),
  addFolder: () => store.addFolder(false),
  addSubfolder: () => store.addFolder(true),
  removeFolder: () => store.removeFolder(),
};

const backgroundInput = byId<HTMLInputElement>('background-file');
backgroundInput.onchange = async () => {
  const file = backgroundInput.files?.[0];
  backgroundInput.value = '';
  if (!file) return;
  try {
    const image = await addImage(file);
    store.cancelPlacing();
    const { doc } = store;
    // Passend en gecentreerd op het vel; daarna met de muis te verplaatsen.
    const scale = Math.min(doc.width / image.width, doc.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    doc.background = {
      image: image.id,
      x: doc.x + (doc.width - width) / 2,
      y: doc.y + (doc.height - height) / 2,
      width,
      height,
      opacity: doc.background?.opacity ?? 0.5,
      visible: true,
      locked: false,
    };
    store.commit('geom');
    if (!image.saved) alert('De browser kon de achtergrond niet bewaren. Na het herladen van de pagina is hij weg.');
  } catch (err) {
    alert(err instanceof Error ? err.message : 'De afbeelding kon niet worden geopend.');
  }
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
    // De hulpmiddelen staan niet in het bestand; laat ze staan zodat je ermee verder kunt werken.
    if (store.doc.frame.on) doc.frame = store.doc.frame;
    doc.background = store.doc.background;
    store.replaceDoc(doc);
    canvas.fit();
    if (warnings.length) {
      alert(`Alleen paden en groepen worden ondersteund. Genegeerd: ${warnings.join(', ')}.\nDe tekening kan er daardoor anders uitzien.`);
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : 'Het bestand kon niet worden geopend.');
  }
};

/** Bij het eerste bezoek staat het logo als voorbeeld op het vel; daarna komt de eigen tekening terug. */
async function showLogo(): Promise<void> {
  try {
    const response = await fetch('logo.svg');
    if (response.ok && store.showExample(importSvg(await response.text()).doc)) canvas.fit();
  } catch {
    // Zonder logo begint de editor gewoon met een leeg vel.
  }
}
if (store.firstVisit) void showLogo();

// --- eigenschappen van de map en het vel ------------------------------------

const styleTitle = byId<HTMLElement>('style-title');
const fillOn = byId<HTMLInputElement>('fill-on');
const fill = byId<HTMLInputElement>('fill');
const strokeOn = byId<HTMLInputElement>('stroke-on');
const stroke = byId<HTMLInputElement>('stroke');
const strokeWidth = byId<HTMLInputElement>('stroke-width');
const docWidth = byId<HTMLInputElement>('doc-width');
const docHeight = byId<HTMLInputElement>('doc-height');

const frameOn = byId<HTMLInputElement>('frame-on');
const frameInputs = (['x', 'y', 'width', 'height'] as const).map((key) => ({ key, el: byId<HTMLInputElement>(`frame-${key}`) }));
const opacity = byId<HTMLInputElement>('background-opacity');
const backgroundControls = byId<HTMLElement>('background-controls');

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
  for (const [el, n] of [[strokeWidth, f.strokeWidth], [docWidth, store.doc.width], [docHeight, store.doc.height],
    ...frameInputs.map(({ key, el }) => [el, store.doc.frame[key]] as const)] as const) {
    if (el !== document.activeElement) el.value = String(n);
  }
  frameOn.checked = store.doc.frame.on;
  const bg = store.doc.background;
  backgroundControls.hidden = !bg;
  if (bg) {
    opacity.value = String(bg.opacity);
    button('lockBackground').setAttribute('aria-pressed', String(bg.locked));
    button('showBackground').setAttribute('aria-pressed', String(bg.visible));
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
frameOn.oninput = () => {
  store.doc.frame.on = frameOn.checked;
  store.emit('geom');
};
for (const { key, el } of frameInputs) {
  el.oninput = () => {
    const n = el.valueAsNumber;
    if (!Number.isFinite(n) || (n <= 0 && (key === 'width' || key === 'height'))) return;
    store.doc.frame[key] = n;
    store.doc.frame.on = true;
    store.emit('geom');
  };
}
opacity.oninput = () => {
  if (store.doc.background) store.doc.background.opacity = opacity.valueAsNumber;
  store.emit('geom');
};
for (const el of [frameOn, opacity, ...frameInputs.map((f) => f.el), fill, fillOn, stroke, strokeOn, strokeWidth, docWidth, docHeight]) {
  // Tijdens het plaatsen hoort het zwevende commando nog niet in de geschiedenis.
  el.addEventListener('focus', () => store.cancelPlacing());
  el.addEventListener('change', () => store.commit('geom'));
  el.addEventListener('blur', showProperties);
}

// Afbeelding van de vorige sessie; zonder afbeelding heeft de verwijzing geen zin meer.
const restoring = store.doc.background?.image;
void restoreImage(restoring).then((found) => {
  if (found) store.emit('geom');
  else if (restoring && store.doc.background?.image === restoring) actions.removeBackground();
});

// --- commando's plakken -----------------------------------------------------

const pasteDialog = byId<HTMLDialogElement>('paste-dialog');
const pasteText = byId<HTMLTextAreaElement>('paste-text');
const pasteInfo = byId<HTMLElement>('paste-info');
const pasteInsert = byId<HTMLButtonElement>('paste-insert');
const pasteReplace = byId<HTMLButtonElement>('paste-replace');

function openPaste(text = ''): void {
  store.cancelPlacing();
  pasteText.value = text;
  byId<HTMLElement>('paste-title').textContent = `Commando’s plakken in ${store.folder.name}`;
  checkPaste();
  pasteDialog.showModal();
  pasteText.focus();
}

function checkPaste(): void {
  const insertion = store.readPasted(pasteText.value, false);
  const replacement = store.readPasted(pasteText.value, true);
  pasteInsert.disabled = !insertion.cmds.length;
  pasteReplace.disabled = !replacement.cmds.length;
  pasteInfo.classList.toggle('error', !!insertion.error);
  pasteInfo.textContent = insertion.error ||
    (insertion.cmds.length ? `${insertion.cmds.length} commando’s herkend` : 'Bijvoorbeeld: M 13.3 34.7 C 16.1 34.6 14.5 36.3 19.9 34.9');
}

function finishPaste(replace: boolean): void {
  if (store.paste(pasteText.value, replace)) pasteDialog.close();
}
pasteText.oninput = checkPaste;
pasteText.onkeydown = (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finishPaste(false);
};
pasteInsert.onclick = () => finishPaste(false);
pasteReplace.onclick = () => finishPaste(true);
byId<HTMLButtonElement>('paste-cancel').onclick = () => pasteDialog.close();

// --- nieuw pad uit gekozen punten --------------------------------------------

const pickBar = byId<HTMLElement>('pick-bar');
const pickInfo = byId<HTMLElement>('pick-info');
const pickUndo = byId<HTMLButtonElement>('pick-undo');
const pickDone = byId<HTMLButtonElement>('pick-done');
const targetDialog = byId<HTMLDialogElement>('target-dialog');
const targetSelect = byId<HTMLSelectElement>('target');
const targetName = byId<HTMLInputElement>('target-name');
const targetNameRow = byId<HTMLElement>('target-name-row');

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function showChain(): void {
  const { chain } = store;
  pickBar.hidden = !chain;
  button('pick').setAttribute('aria-pressed', String(!!chain));
  if (!chain) return;
  const n = chain.steps.length;
  pickInfo.textContent = n
    ? `${count(n, 'punt', 'punten')}: ${count(chain.segmentCount, 'segment', 'segmenten')}, ${count(chain.lineCount, 'ingevoegde lijn', 'ingevoegde lijnen')}`
    : 'Klik het startpunt aan';
  pickUndo.disabled = n === 0;
  pickDone.disabled = n < 2;
}
store.on(showChain);
showChain();

/** Kies een map voor het pad uit gekozen punten, of voor de segmenten die verhuizen. */
let targetFor: 'chain' | 'move' = 'chain';
function openTarget(purpose: typeof targetFor): void {
  if (purpose === 'chain' ? !store.chain || store.chain.steps.length < 2 : !store.hasSegments) return;
  targetFor = purpose;
  byId<HTMLElement>('target-title').textContent = purpose === 'chain' ? 'Nieuw pad plaatsen in' : 'Segmenten verplaatsen naar';
  const options = [new Option('Nieuwe map', '')];
  const add = (list: Folder[], depth: number): void => {
    for (const f of list) {
      const option = new Option('\u00a0'.repeat(depth * 3) + f.name, f.id);
      option.disabled = purpose === 'move' && f.id === store.folderId;
      options.push(option);
      add(f.children, depth + 1);
    }
  };
  add(store.doc.folders, 0);
  targetSelect.replaceChildren(...options);
  targetName.value = store.freeName();
  targetNameRow.hidden = false;
  targetDialog.showModal();
  targetName.focus();
  targetName.select();
}

pickUndo.onclick = () => store.unpick();
pickDone.onclick = () => openTarget('chain');
byId<HTMLButtonElement>('pick-cancel').onclick = () => store.cancelPlacing();
pickBar.addEventListener('click', (e) => {
  // Na een muisklik hoort Enter weer 'overnemen' te betekenen, niet dezelfde knop nog eens.
  if (e.detail) (document.activeElement as HTMLElement | null)?.blur?.();
});
targetSelect.onchange = () => (targetNameRow.hidden = targetSelect.value !== '');
byId<HTMLButtonElement>('target-cancel').onclick = () => targetDialog.close();
byId<HTMLFormElement>('target-form').onsubmit = () => {
  if (targetFor === 'chain') store.finishPicking(targetSelect.value, targetName.value);
  else store.moveCmds(targetSelect.value, targetName.value);
};

/** Vinkjes, schuifjes en kleurkiezers nemen geen tekst aan en mogen sneltoetsen dus niet blokkeren. */
const TEXT_FIELD = 'textarea, input:not([type="checkbox"], [type="color"], [type="range"])';

addEventListener('copy', (e) => {
  // Geselecteerde tekst, zoals een getal in een veld, kopieert de browser zelf.
  if ((e.target as Element).matches?.(TEXT_FIELD) || pasteDialog.open || targetDialog.open || store.chain) return;
  const text = store.copyText();
  if (!text || getSelection()?.toString()) return;
  e.clipboardData?.setData('text/plain', text);
  e.preventDefault();
});

addEventListener('paste', (e) => {
  const target = e.target as Element;
  const text = e.clipboardData?.getData('text/plain').trim() ?? '';
  if (pasteDialog.open || targetDialog.open || store.chain || !text) return;
  if (target.matches?.(TEXT_FIELD)) {
    // In een waardeveld blijft het plakken van een los getal gewoon werken.
    if (!target.matches('.val') || !/[mlvhcsqtaz]/i.test(text)) return;
  }
  e.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur?.();
  if (!store.paste(text, false)) openPaste(text);
});

// --- toetsenbord ------------------------------------------------------------

addEventListener('keydown', (e) => {
  if (pasteDialog.open || targetDialog.open) return;
  if (canvas.transforming) {
    // Tijdens het slepen zou een andere bewerking door de volgende muisbeweging verloren gaan.
    e.preventDefault();
    if (e.key === 'Escape') canvas.cancelTransform();
    return;
  }
  const target = e.target as HTMLElement;
  const inValue = target.matches('input.val');
  // Een veld in een net gesloten venster houdt nog heel even de focus; dat telt niet mee.
  const inOtherField = target.matches(TEXT_FIELD) && !inValue && !target.closest('dialog:not([open])');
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

  if (store.chain) {
    // Tijdens het kiezen werken alleen deze toetsen, zodat een letter de keuze niet wist.
    if (pickBar.contains(target) && e.key === 'Enter') return;
    const run = { Enter: () => openTarget('chain'), Escape: () => store.cancelPlacing(), Backspace: () => store.unpick() }[e.key];
    if (run) {
      e.preventDefault();
      run();
    }
    return;
  }

  if (store.splitting !== null && ['Enter', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    if (e.key === 'Enter') store.finishSplit(canvas.splitDecimals);
    else store.slideSplit(store.splitting + (e.key === 'ArrowLeft' ? -0.01 : 0.01));
    return;
  }

  if (e.key === 'Escape') {
    if (!closeMenu() && !store.cancelPlacing() && !store.clearMarks()) target.blur();
  } else if (COMMANDS.some((c) => c.type === key)) {
    e.preventDefault();
    if (e.repeat) return;
    closeMenu();
    insert(key as CmdType);
  } else if (key === 'K') {
    e.preventDefault();
    closeMenu();
    target.blur();
    store.startSplit();
  } else if (key === 'R') {
    e.preventDefault();
    if (e.repeat) return;
    closeMenu();
    target.blur();
    store.reverseCmds();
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
