import { newDoc, newFolder, type Doc, type Folder } from './model.js';
import { parseD, round, toD } from './path.js';
import { determinant, IDENTITY, multiply, transformCmds, type Matrix } from './transform.js';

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

/** De transform van het element zelf, gecombineerd met die van de groepen eromheen. */
function matrixOf(el: Element, outer: Matrix): Matrix {
  const own = (el as SVGGraphicsElement).transform.baseVal.consolidate()?.matrix;
  return own ? multiply(outer, [own.a, own.b, own.c, own.d, own.e, own.f]) : outer;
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

  const readPath = (el: Element, f: Folder, m: Matrix): void => {
    const d = el.getAttribute('d') ?? '';
    const moved = m.some((n, i) => n !== IDENTITY[i]);
    // De transform wordt in de coördinaten verwerkt; pas daarna wordt er afgerond.
    const cmds = parseD(d, moved ? 10 : 4);
    f.cmds = moved ? transformCmds(cmds, new Set(cmds.keys()), m, 4) : cmds;
    const fill = color(prop(el, 'fill'), '#000000');
    const stroke = color(prop(el, 'stroke'), 'none');
    f.fillOn = fill !== 'none';
    f.strokeOn = stroke !== 'none';
    f.fill = f.fillOn ? fill : savedColor(el, 'data-fill') ?? f.fill;
    f.stroke = f.strokeOn ? stroke : savedColor(el, 'data-stroke') ?? f.stroke;
    const width = parseFloat(prop(el, 'stroke-width') ?? '1');
    const scale = Math.sqrt(Math.abs(determinant(m)));
    f.strokeWidth = round((Number.isFinite(width) ? width : 1) * scale, 4);
    const [a, b, c, e] = m;
    const uneven = Math.abs(a * c + b * e) > 1e-6 * scale ** 2 || Math.abs(Math.hypot(a, b) - Math.hypot(c, e)) > 1e-6 * scale;
    if (f.strokeOn && uneven) ignored.add('ongelijk geschaalde lijndikte');
    for (const name of INHERITED) {
      const value = prop(el, name);
      if (value) f.attrs[name] = value;
      if (value && moved && name === 'stroke-dasharray') {
        f.attrs[name] = value.replace(/[\d.]+(?:e[+-]?\d+)?/gi, (n) => String(round(Number(n) * scale, 4)));
      }
    }
    const opacity = ownProp(el, 'opacity');
    if (opacity) f.attrs.opacity = opacity;
  };

  let count = 0;
  const walk = (parent: Element, owner: Folder | null, outer: Matrix): Folder[] => {
    const list: Folder[] = [];
    for (const el of parent.children) {
      if (el.namespaceURI !== SVG_NS || ['title', 'desc', 'metadata'].includes(el.localName)) continue;
      if (el.localName !== 'g' && el.localName !== 'path') {
        ignored.add(`<${el.localName}>`);
        continue;
      }
      if ((el as SVGElement).style?.getPropertyValue('transform')) ignored.add('transform in CSS');
      const m = matrixOf(el, outer);
      if (owner && el.localName === 'path' && el.hasAttribute('data-own')) {
        readPath(el, owner, m);
        continue;
      }
      const f = newFolder('');
      count++;
      f.name = el.getAttribute('data-name') || el.id || `${el.localName === 'g' ? 'Groep' : 'Pad'} ${count}`;
      f.visible = ownProp(el, 'display') !== 'none';
      if (el.localName === 'path') readPath(el, f, m);
      else {
        if (ownProp(el, 'opacity')) ignored.add('opacity op <g>');
        f.children = walk(el, f, m);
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
  const folders = walk(root, null, IDENTITY);
  const doc = newDoc({ x, y, width, height });
  if (folders.length) doc.folders = folders;
  return { doc, warnings: [...ignored] };
}
