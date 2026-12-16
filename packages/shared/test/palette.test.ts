import { describe, expect, it } from 'vitest';
import {
  aseFile,
  bookPalette,
  corelPaletteXml,
  coverGeometry,
  coverGuidesTex,
  defaultCover,
  defaultPageDesign,
  parseXml,
  printMarksTex,
  projectToIdml,
  rgbToCmyk,
} from '../src/index.js';

const design = () => {
  const d = defaultPageDesign('Ona yurt');
  d.paragraphStyles = [
    { id: 'iqtibos', name: 'Iqtibos', color: '1f3a5f' },
    { id: 'izoh', name: 'Izoh', color: '1F3A5F' },
  ];
  d.characterStyles = [{ id: 'urgu', name: 'Urgʻu', color: 'C0392B' }];
  return d;
};

describe('book colours', () => {
  it('collects style and cover colours once, named after their first user', () => {
    const cover = { ...defaultCover('Ona yurt'), frontColor: 'C0392B', spineColor: '2E7D32' };
    const p = bookPalette(design(), cover);
    expect(p.slice(0, 3).map((c) => [c.name, c.hex])).toEqual([
      ['Iqtibos', '1F3A5F'],
      ['Urgʻu', 'C0392B'],
      ['Muqova: umurtqa', '2E7D32'],
    ]);
    // «Izoh» has Iqtibos' colour, the front Urgʻu's: not listed again.
    expect(p.map((c) => c.name)).not.toContain('Izoh');
    expect(p.map((c) => c.name)).not.toContain('Muqova: old tomoni');
    expect(new Set(p.map((c) => c.hex)).size).toBe(p.length);
    expect(bookPalette(null, null)).toEqual([]);
  });

  it('turns RGB into CMYK by the simple formula', () => {
    expect(rgbToCmyk('000000')).toEqual([0, 0, 0, 100]);
    expect(rgbToCmyk('FFFFFF')).toEqual([0, 0, 0, 0]);
    expect(rgbToCmyk('FF0000')).toEqual([0, 100, 100, 0]);
    expect(rgbToCmyk('1F3A5F')).toEqual([67, 39, 0, 63]);
  });

  it('writes a CorelDRAW palette and an Adobe swatch file', () => {
    const p = bookPalette(design(), null);
    const xml = corelPaletteXml('Ona yurt ranglari', p);
    expect(() => parseXml(xml)).not.toThrow();
    expect(xml).toContain('<color cs="RGB" tints="0.122,0.227,0.373" name="Iqtibos"/>');
    expect(xml).toContain('<color cs="CMYK" tints="0.67,0.39,0,0.63" name="Iqtibos (CMYK)"/>');
    // ASE: header, then group start, 2 colours, group end, twice.
    const ase = aseFile('Ona yurt ranglari', p);
    const d = new DataView(ase.buffer);
    expect(String.fromCharCode(...ase.slice(0, 4))).toBe('ASEF');
    expect(d.getUint16(4)).toBe(1);
    expect(d.getUint32(8)).toBe(8);
    const types: number[] = [];
    for (let o = 12; o < ase.length; o += 6 + d.getUint32(o + 2)) types.push(d.getUint16(o));
    expect(types).toEqual([0xc001, 1, 1, 0xc002, 0xc001, 1, 1, 0xc002]);
    // The first colour: its name in UTF-16, then «RGB » and three floats.
    const first = 12 + 6 + d.getUint32(12 + 2);
    const nameLen = d.getUint16(first + 6);
    expect(nameLen).toBe('Iqtibos'.length + 1);
    const model = first + 6 + 2 + nameLen * 2;
    expect(String.fromCharCode(...ase.slice(model, model + 4))).toBe('RGB ');
    expect(d.getFloat32(model + 4)).toBeCloseTo(0x1f / 255, 5);
  });
});

describe('colours in InDesign', () => {
  it('names the swatches, adds their CMYK twins and puts them in groups', () => {
    const cover = defaultCover('Ona yurt');
    const r = projectToIdml({
      title: 'Ona yurt',
      mainTex: '\\documentclass{article}\\usepackage{sahifa}\\begin{document}\\begin{uslub}{iqtibos}Matn\\end{uslub}\\end{document}',
      design: design(),
      colours: bookPalette(design(), cover),
    });
    const g = r.parts['Resources/Graphic.xml']!;
    expect(() => parseXml(g)).not.toThrow();
    expect(g).toContain('<Color Self="Color/RGB 1F3A5F" Model="Process" Space="RGB" ColorValue="31 58 95" ColorOverride="Normal" Name="Iqtibos"');
    expect(g).toContain('<Color Self="Color/CMYK 1F3A5F" Model="Process" Space="CMYK" ColorValue="67 39 0 63" ColorOverride="Normal" Name="Iqtibos (CMYK)"');
    expect(g).toContain(`Name="Muqova: yozuv"`);
    expect(g).toContain('Name="Formula (LaTeX)"');
    expect(g).toMatch(/<ColorGroup Self="ColorGroup\/\[Root Color Group\]" Name="\[Root Color Group\]" IsRootColorGroup="true">/);
    const group = /<ColorGroup Self="ColorGroup\/Oversells kitob"[^>]*>(.*?)<\/ColorGroup>/.exec(g)![1]!;
    expect(group).toContain('SwatchItemRef="Color/RGB 1F3A5F"');
    expect(g).toMatch(/<ColorGroup Self="ColorGroup\/Bosma uçun \(CMYK\)"[^>]*>.*SwatchItemRef="Color\/CMYK 1F3A5F"/);
    // Every swatch a style uses exists.
    const defined = new Set([...g.matchAll(/<Color Self="([^"]+)"/g)].map((m) => m[1]));
    for (const m of r.parts['Resources/Styles.xml']!.matchAll(/FillColor="(Color\/[^"]+)"/g)) expect(defined.has(m[1]), m[1]).toBe(true);
  });
});

describe('print files', () => {
  it('puts each page inside crop marks with a TrimBox', () => {
    const tex = printMarksTex('kitob.pdf', 'Ona yurt & 2');
    expect(tex).toContain('\\XeTeXpdfpagecount "kitob.pdf"');
    expect(tex).toContain('\\ovss=12mm');
    expect(tex).toContain('/TrimBox [');
    expect(tex).toContain('Ona yurt \\& 2');
    expect(tex.match(/\\ovs[hv]@mark\{/g)).toHaveLength(8);
  });

  it('draws the cover guides where the cover geometry puts them', () => {
    const cover = { ...defaultCover('Ona yurt'), pages: 240 };
    const g = coverGeometry(cover);
    const tex = coverGuidesTex('muqova.pdf', cover);
    expect(tex).toContain(`paperwidth=${g.page.w}mm,paperheight=${g.page.h}mm`);
    expect(tex).toContain(`\\draw[magenta,line width=0.5pt] (${g.spineX},`);
    expect(tex).toContain(`Umurtqa ${g.spine} mm`);
    expect(tex).toContain(`Bleed (${g.edge} mm)`);
    expect(coverGuidesTex('muqova.pdf', { ...cover, binding: 'qattiq' })).toContain('Qayrilma (15 mm)');
  });
});
