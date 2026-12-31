import { byId } from './dom.js';

const STORAGE_KEY = 'svg-webedit-panel';
const MIN = 250;

/** Maakt het linkerpaneel in breedte versleepbaar en onthoudt de gekozen breedte. */
export function initSplitter(): void {
  const splitter = byId<HTMLElement>('splitter');
  const panel = byId<HTMLElement>('panel');

  // Het stylesheet begrenst de breedte ook, voor als het venster later kleiner wordt.
  const resize = (width: number): void => {
    const px = Math.round(Math.max(MIN, Math.min(width, innerWidth * 0.75)));
    document.body.style.setProperty('--panel', `${px}px`);
  };
  const reset = (): void => {
    document.body.style.removeProperty('--panel');
    remember('');
  };
  const remember = (value = document.body.style.getPropertyValue('--panel')): void => {
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Zonder opslag geldt de breedte alleen tot de pagina sluit.
    }
  };

  try {
    const saved = parseFloat(localStorage.getItem(STORAGE_KEY) ?? '');
    if (saved > 0) document.body.style.setProperty('--panel', `${saved}px`);
  } catch {
    // Geen toegang tot de opslag: gebruik de standaardbreedte.
  }

  let grip: number | null = null; // afstand tussen de muis en de rand van het paneel
  splitter.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip = panel.offsetWidth - e.clientX;
    splitter.setPointerCapture(e.pointerId);
  };
  splitter.onpointermove = (e) => {
    if (grip !== null) resize(e.clientX + grip);
  };
  splitter.onlostpointercapture = () => {
    if (grip === null) return;
    grip = null;
    remember();
  };
  splitter.ondblclick = reset;
  splitter.onkeydown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    resize(panel.offsetWidth + (e.key === 'ArrowLeft' ? -10 : 10));
    remember();
  };
}
