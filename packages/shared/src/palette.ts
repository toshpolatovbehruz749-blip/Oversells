import type { CoverSpec } from './cover.js';
import type { PageDesignSpec } from './page-design.js';

/** A colour of the book with the name a designer sees in a swatch panel. */
export interface BookColour {
  name: string;
  /** RRGGBB, upper case. */
  hex: string;
}

/**
 * The book's colours: those of its paragraph and character styles (named after the style), then
 * the cover's. Each colour once, under its first name; at most 60.
 */
export function bookPalette(design?: PageDesignSpec | null, cover?: CoverSpec | null): BookColour[] {
  const out: BookColour[] = [];
  const names = new Set<string>();
  const add = (name: string, hex: string | undefined) => {
    if (!hex || !/^[0-9A-Fa-f]{6}$/.test(hex)) return;
    const h = hex.toUpperCase();
    if (out.some((c) => c.hex === h) || out.length >= 60) return;
    let n = name.trim().slice(0, 60) || h;
    for (let i = 2; names.has(n); i++) n = `${name.trim().slice(0, 56)} ${i}`;
    names.add(n);
    out.push({ name: n, hex: h });
  };
  for (const s of design?.paragraphStyles ?? []) add(s.name, s.color);
  for (const s of design?.characterStyles ?? []) add(s.name, s.color);
  if (cover) {
    add('Muqova: old tomoni', cover.frontColor);
    add('Muqova: umurtqa', cover.spineColor);
    add('Muqova: orqa tomoni', cover.backColor);
    add('Muqova: yozuv', cover.textColor);
  }
  return out;
}

/**
 * CMYK percentages of an RGB colour by the simple formula (no colour profile): a starting point
 * for print, close to but not the same as what a printer's profile gives.
 */
export function rgbToCmyk(hex: string): [number, number, number, number] {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  const c = (1 - r - k) / (1 - k);
  const m = (1 - g - k) / (1 - k);
  const y = (1 - b - k) / (1 - k);
  return [c, m, y, k].map((v) => Math.round(v * 100)) as [number, number, number, number];
}

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unit = (v: number) => (Math.round(v * 1000) / 1000).toString();

/**
 * A CorelDRAW palette (.xml, Window → Palettes → Open Palette): the colours in RGB as in the PDF,
 * then their CMYK twins for print.
 */
export function corelPaletteXml(title: string, colours: BookColour[]): string {
  const rgb = colours.map((c) => {
    const v = [0, 2, 4].map((i) => unit(parseInt(c.hex.slice(i, i + 2), 16) / 255)).join(',');
    return `<color cs="RGB" tints="${v}" name="${xmlEsc(c.name)}"/>`;
  });
  const cmyk = colours.map((c) => `<color cs="CMYK" tints="${rgbToCmyk(c.hex).map((v) => unit(v / 100)).join(',')}" name="${xmlEsc(`${c.name} (CMYK)`)}"/>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<palette name="${xmlEsc(title)}">`,
    '<colors>',
    `<page>${rgb.join('')}${cmyk.join('')}</page>`,
    '</colors>',
    '</palette>',
    '',
  ].join('\n');
}

/**
 * The colours as an Adobe Swatch Exchange file (.ase): opened by InDesign, Illustrator,
 * Photoshop and CorelDRAW. One group «<title>» with the RGB colours, one with the CMYK twins.
 */
export function aseFile(title: string, colours: BookColour[]): Uint8Array {
  const blocks: Uint8Array[] = [];
  const nameBytes = (s: string) => {
    const units = [...s.slice(0, 120)].flatMap((ch) => {
      const cp = ch.codePointAt(0)!;
      if (cp <= 0xffff) return [cp];
      const v = cp - 0x10000;
      return [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)];
    });
    const b = new Uint8Array(2 + (units.length + 1) * 2);
    const d = new DataView(b.buffer);
    d.setUint16(0, units.length + 1);
    units.forEach((u, i) => d.setUint16(2 + i * 2, u));
    return b;
  };
  const block = (type: number, body: Uint8Array) => {
    const b = new Uint8Array(6 + body.length);
    const d = new DataView(b.buffer);
    d.setUint16(0, type);
    d.setUint32(2, body.length);
    b.set(body, 6);
    blocks.push(b);
  };
  const colour = (name: string, model: 'RGB ' | 'CMYK', values: number[]) => {
    const n = nameBytes(name);
    const body = new Uint8Array(n.length + 4 + values.length * 4 + 2);
    const d = new DataView(body.buffer);
    body.set(n, 0);
    for (let i = 0; i < 4; i++) body[n.length + i] = model.charCodeAt(i);
    values.forEach((v, i) => d.setFloat32(n.length + 4 + i * 4, v));
    d.setUint16(body.length - 2, 0); // global
    block(0x0001, body);
  };
  const group = (name: string, fill: () => void) => {
    block(0xc001, nameBytes(name));
    fill();
    block(0xc002, new Uint8Array(0));
  };
  group(title, () => {
    for (const c of colours) colour(c.name, 'RGB ', [0, 2, 4].map((i) => parseInt(c.hex.slice(i, i + 2), 16) / 255));
  });
  group(`${title} (CMYK)`, () => {
    for (const c of colours) colour(`${c.name} (CMYK)`, 'CMYK', rgbToCmyk(c.hex).map((v) => v / 100));
  });
  const head = new Uint8Array(12);
  const hd = new DataView(head.buffer);
  head.set([0x41, 0x53, 0x45, 0x46]); // ASEF
  hd.setUint16(4, 1);
  hd.setUint16(6, 0);
  hd.setUint32(8, blocks.length);
  const total = blocks.reduce((a, b) => a + b.length, head.length);
  const out = new Uint8Array(total);
  out.set(head, 0);
  let o = head.length;
  for (const b of blocks) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}
