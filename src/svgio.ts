import { newDoc, newFolder, type Doc, type Folder } from './model.js';
import { parseD, toD } from './path.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const INHERITED = [
  'fill-rule', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'fill-opacity', 'stroke-opacity',
];

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Attributen van het pad van een map; gebruikt door zowel het tekenvel als de export. */
export function pathAttrs(f: Folder): Record<string, string> {
  return {
    d: toD(f.cmds),
    fill: f.fillOn ? f.fill : 'none',
    stroke: f.strokeOn ? f.stroke : 'none',
    'stroke-width': String(f.strokeWidth),
    ...f.attrs,
  };
}

export function exportSvg(doc: Doc): string {
  const attrs = (o: Record<string, string>): string =>
    Object.entries(o).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  const write = (f: Folder, pad: string): string => {
    const own: Record<string, string> = { 'data-name': f.name };
    if (!f.visible) own.display = 'none';
    const style = pathAttrs(f);
    // Kleuren die uit staan gaan mee in data-attributen, zodat ze bij het openen terugkomen.
    if (!f.fillOn) style['data-fill'] = f.fill;
    if (!f.strokeOn) style['data-stroke'] = f.stroke;
    if (!f.children.length && f.cmds.length) return `${pad}<path${attrs({ ...own, ...style })}/>\n`;
    // data-own: dit pad hoort bij de map zelf en is geen submap. Ook een leeg pad bewaart de stijl.
    const path = `${pad}  <path data-own=""${attrs(style)}/>\n`;
    return `${pad}<g${attrs(own)}>\n${path}${f.children.map((c) => write(c, pad + '  ')).join('')}${pad}</g>\n`;
  };
  return (
    `<svg xmlns="${SVG_NS}" width="${doc.width}" height="${doc.height}" ` +
    `viewBox="${doc.x} ${doc.y} ${doc.width} ${doc.height}">\n` +
    doc.folders.map((f) => write(f, '  ')).join('') +
    '</svg>\n'
  );
}

function ownProp(el: Element, name: string): string | null {
  const inline = (el as SVGElement).style?.getPropertyValue(name);
  return inline || el.getAttribute(name);
}

function prop(el: Element, name: string): string | null {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const value = ownProp(e, name);
    if (value && value !== 'inherit') return value.trim();
  }
  return null;
}

export function importSvg(text: string): { doc: Doc; warnings: string[] } {
  const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = xml.documentElement;
  if (root.localName !== 'svg' || xml.querySelector('parsererror')) {
    throw new Error('Dit is geen geldig SVG-bestand.');
  }
  const ignored = new Set<string>();

  const color = (value: string | null, fallback: string): string => {
    if (!value) return fallback;
    if (value === 'none' || value === 'transparent') return 'none';
    if (value === 'currentColor') return '#000000';
    if (!CSS.supports('color', value)) {
      ignored.add('verloop/patroon');
      return '#000000';
    }
    return value;
  };

  const savedColor = (el: Element, name: string): string | null => {
    const value = el.getAttribute(name);
    return value && CSS.supports('color', value) ? value : null;
  };

  const readStyle = (el: Element, f: Folder): void => {
    f.cmds = parseD(el.getAttribute('d') ?? '');
    const fill = color(prop(el, 'fill'), '#000000');
    const stroke = color(prop(el, 'stroke'), 'none');
    f.fillOn = fill !== 'none';
    f.strokeOn = stroke !== 'none';
    f.fill = f.fillOn ? fill : savedColor(el, 'data-fill') ?? f.fill;
    f.stroke = f.strokeOn ? stroke : savedColor(el, 'data-stroke') ?? f.stroke;
    const width = parseFloat(prop(el, 'stroke-width') ?? '1');
    f.strokeWidth = Number.isFinite(width) ? width : 1;
    for (const name of INHERITED) {
      const value = prop(el, name);
      if (value) f.attrs[name] = value;
    }
    const opacity = ownProp(el, 'opacity');
    if (opacity) f.attrs.opacity = opacity;
  };

  let count = 0;
  const walk = (parent: Element, owner: Folder | null): Folder[] => {
    const list: Folder[] = [];
    for (const el of parent.children) {
      if (el.namespaceURI !== SVG_NS || ['title', 'desc', 'metadata'].includes(el.localName)) continue;
      if (el.localName !== 'g' && el.localName !== 'path') {
        ignored.add(`<${el.localName}>`);
        continue;
      }
      if (el.hasAttribute('transform')) ignored.add('transform');
      if (owner && el.localName === 'path' && el.hasAttribute('data-own')) {
        readStyle(el, owner);
        continue;
      }
      const f = newFolder('');
      count++;
      f.name = el.getAttribute('data-name') || el.id || `${el.localName === 'g' ? 'Groep' : 'Pad'} ${count}`;
      f.visible = ownProp(el, 'display') !== 'none';
      if (el.localName === 'path') readStyle(el, f);
      else {
        if (ownProp(el, 'opacity')) ignored.add('opacity op <g>');
        f.children = walk(el, f);
      }
      list.push(f);
    }
    return list;
  };

  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  const size = (name: string): number => {
    const n = parseFloat(root.getAttribute(name) ?? '');
    return n > 0 ? n : 100;
  };
  const [x, y, width, height] = hasBox ? box : [0, 0, size('width'), size('height')];
  const folders = walk(root, null);
  const doc = newDoc({ x, y, width, height });
  if (folders.length) doc.folders = folders;
  return { doc, warnings: [...ignored] };
}
