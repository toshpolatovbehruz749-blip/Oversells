import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { deflateSync } from 'node:zlib';
import { defaultCover, idmlToLatex } from '@oversells/shared';
import { createTestContext, multipart, type TestContext } from '../helpers/context.js';
import { FakeRunner } from '../helpers/fake-runner.js';

/** A real (tiny) PNG of w × h pixels at 300 ppi. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(11811, 0);
  phys.writeUInt32BE(11811, 4);
  phys[8] = 1;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('pHYs', phys), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('InDesign (IDML) export', () => {
  let ctx: TestContext;
  afterEach(() => ctx?.close());

  const project = async (template: string, name = 'Ona yurt') =>
    (await ctx.api.inject({ method: 'POST', url: '/api/projects', payload: { name, template } })).json().project as { id: string; mainFile: string };

  it('gives a project without pictures as one .idml that the import reads back', async () => {
    ctx = await createTestContext(new FakeRunner());
    const p = await project('roman');
    const res = await ctx.api.inject(`/api/projects/${p.id}/idml`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.adobe.indesign-idml-package');
    expect(res.headers['content-disposition']).toContain('Ona%20yurt.idml');
    // mimetype is the first entry, stored.
    expect(res.rawPayload.subarray(30, 38).toString('latin1')).toBe('mimetype');
    expect(res.rawPayload.readUInt16LE(8)).toBe(0);
    const parts = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(res.rawPayload))).map(([k, v]) => [k, strFromU8(v)]));
    const back = idmlToLatex(parts, 'Ona yurt');
    expect(back.mainTex).toContain('Qishloq tongi');
    // The design's styles go over with their names.
    expect(back.design.paragraphStyles.length).toBeGreaterThan(3);
    expect(JSON.parse(decodeURIComponent(res.headers['x-oversells-warnings'] as string))).toEqual([{ kind: 'fontsNeedPdf' }]);
  });

  it('packs pictures into Links/ next to the .idml, sized from the file', async () => {
    ctx = await createTestContext(new FakeRunner());
    const p = await project('blank', 'Rasmli');
    const up = await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/upload?folder=rasmlar`, ...multipart([{ name: 'daryo.png', data: png(600, 400) }]) });
    expect(up.statusCode).toBe(201);
    const files = (await ctx.api.inject(`/api/projects/${p.id}`)).json().project.files as { id: string; path: string }[];
    const main = files.find((f) => f.path === p.mainFile)!;
    await ctx.api.inject({
      method: 'PUT',
      url: `/api/projects/${p.id}/files/${main.id}/content`,
      payload: { content: '\\documentclass{article}\n\\begin{document}\nMatn.\n\\includegraphics[width=0.5\\linewidth]{rasmlar/daryo}\n$x^2$ va \\includegraphics{yoq.png}\n\\end{document}\n' },
    });
    const res = await ctx.api.inject(`/api/projects/${p.id}/idml`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toContain('(InDesign).zip');
    const pkg = unzipSync(new Uint8Array(res.rawPayload));
    expect(Object.keys(pkg).sort()).toEqual(['Links/daryo.png', 'Rasmli.idml']);
    const idml = Object.fromEntries(Object.entries(unzipSync(pkg['Rasmli.idml']!)).map(([k, v]) => [k, strFromU8(v)]));
    const story = Object.entries(idml).find(([k, v]) => k.startsWith('Stories/') && v.includes('<Rectangle'))![1];
    expect(story).toContain('LinkResourceURI="file:Links/daryo.png"');
    // 600 px at 300 ppi is 144 pt.
    expect(story).toContain('Right="144" Bottom="96"');
    const warnings = JSON.parse(decodeURIComponent(res.headers['x-oversells-warnings'] as string));
    expect(warnings).toEqual(expect.arrayContaining([{ kind: 'formulas', count: 1 }, { kind: 'missingPicture', name: 'yoq.png' }]));
    // The package back through the import: the picture is in its place again.
    const boundary = '----oversells-test';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="Rasmli (InDesign).zip"\r\nContent-Type: application/zip\r\n\r\n`),
      res.rawPayload,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const back = await ctx.api.inject({ method: 'POST', url: '/api/projects/import-idml', payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    expect(back.statusCode).toBe(201);
    const detail = (await ctx.api.inject(`/api/projects/${back.json().project.id}`)).json().project;
    expect(detail.files.map((f: { path: string }) => f.path)).toContain('rasmlar/daryo.png');
    const mainBack = detail.files.find((f: { path: string }) => f.path === 'main.tex');
    expect((await ctx.api.inject(`/api/projects/${back.json().project.id}/files/${mainBack.id}`)).body).toMatch(/\\includegraphics\[width=\d+mm\]\{rasmlar\/daryo\.png\}/);
  });

  it('sets formulas and drawings with LaTeX into Links/formulalar.pdf, once for the same text', async () => {
    const runner = new FakeRunner();
    runner.result = (req) => ({
      status: 'success',
      exitCode: 0,
      log: req.mainFile === 'oversells-formulalar.tex' ? 'OVS-SNIP 1 9.12923pt 0.9125pt 75.05798pt\nOVS-SNIP 2 34.5pt 0.0pt 45.9pt\n' : 'log\n',
      console: '',
      pdf: Buffer.from('%PDF-1.5\n% formulalar\n%%EOF\n'),
      synctex: null,
      errorMessage: null,
    });
    ctx = await createTestContext(runner);
    const p = await project('blank', 'Formulali');
    const files = (await ctx.api.inject(`/api/projects/${p.id}`)).json().project.files as { id: string; path: string }[];
    const main = files.find((f) => f.path === p.mainFile)!;
    await ctx.api.inject({
      method: 'PUT',
      url: `/api/projects/${p.id}/files/${main.id}/content`,
      payload: { content: '\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\nTenglama $x^2-1=0$.\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}\n\\end{document}\n' },
    });
    const renders = () => runner.requests.filter((r) => r.mainFile === 'oversells-formulalar.tex');
    const res = await ctx.api.inject(`/api/projects/${p.id}/idml`);
    expect(res.statusCode).toBe(200);
    expect(renders()).toHaveLength(1);
    const doc = renders()[0]!.files.find((f) => f.path === 'oversells-formulalar.tex')!.data.toString('utf8');
    expect(doc).toContain('\\begin{preview}\\sbox\\ovssnippet{$x^2-1=0$}');
    const pkg = unzipSync(new Uint8Array(res.rawPayload));
    expect(Object.keys(pkg).sort()).toEqual(['Formulali.idml', 'Links/formulalar.pdf']);
    const idml = Object.fromEntries(Object.entries(unzipSync(pkg['Formulali.idml']!)).map(([k, v]) => [k, strFromU8(v)]));
    const story = Object.values(idml).find((v) => v.includes('<PDFAttribute'))!;
    expect(story).toContain('PageNumber="1"');
    expect(story).toContain('PageNumber="2"');
    expect(JSON.parse(decodeURIComponent(res.headers['x-oversells-warnings'] as string))).toEqual([{ kind: 'fontsNeedPdf' }]);
    // Unchanged text: the PDF comes from the cache.
    expect((await ctx.api.inject(`/api/projects/${p.id}/idml`)).statusCode).toBe(200);
    expect(renders()).toHaveLength(1);
    // A failed compile leaves them as text, warned about.
    runner.result = () => ({ status: 'failed', exitCode: 1, log: '! Error', console: '', pdf: null, synctex: null, errorMessage: null });
    await ctx.api.inject({
      method: 'PUT',
      url: `/api/projects/${p.id}/files/${main.id}/content`,
      payload: { content: '\\documentclass{article}\n\\begin{document}\nTenglama $y^2$.\n\\end{document}\n' },
    });
    const bad = await ctx.api.inject(`/api/projects/${p.id}/idml`);
    expect(bad.headers['content-type']).toBe('application/vnd.adobe.indesign-idml-package');
    expect(JSON.parse(decodeURIComponent(bad.headers['x-oversells-warnings'] as string))).toEqual([{ kind: 'formulas', count: 1 }, { kind: 'fontsNeedPdf' }]);
  });

  it('takes the page size from the print settings', async () => {
    ctx = await createTestContext(new FakeRunner());
    const p = await project('blank', 'Format');
    await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/files`, payload: { path: 'bosma.sty', content: '\\PassOptionsToPackage{paperwidth=145mm,paperheight=200mm}{geometry}\n' } });
    const res = await ctx.api.inject(`/api/projects/${p.id}/idml`);
    const prefs = strFromU8(unzipSync(new Uint8Array(res.rawPayload))['Resources/Preferences.xml']!);
    expect(prefs).toContain('PageWidth="411.024"');
    expect(prefs).toContain('PageHeight="566.929"');
  });

  it('is for people who can read the project, and gone with the page design flag off', async () => {
    ctx = await createTestContext(new FakeRunner());
    const p = await project('blank');
    expect((await ctx.client().inject(`/api/projects/${p.id}/idml`)).statusCode).toBeGreaterThanOrEqual(401);
    await ctx.close();
    ctx = await createTestContext(new FakeRunner(), { PAGE_DESIGN_ENABLED: 'false' });
    const q = await project('blank');
    expect((await ctx.api.inject(`/api/projects/${q.id}/idml`)).statusCode).toBe(404);
  });

  it('says which InDesign the desktop app found, and nothing elsewhere', async () => {
    ctx = await createTestContext(new FakeRunner());
    expect((await ctx.api.inject('/api/features')).json().features.indesign).toBeNull();
    await ctx.close();
    const dir = await mkdtemp(path.join(tmpdir(), 'oversells-desktop-'));
    await writeFile(path.join(dir, 'indesign'), 'Adobe InDesign 2026\n');
    ctx = await createTestContext(new FakeRunner(), { DESKTOP_STATE_DIR: dir });
    expect((await ctx.api.inject('/api/features')).json().features.indesign).toBe('Adobe InDesign 2026');
    await writeFile(path.join(dir, 'indesign'), '"; rm -rf ~');
    expect((await ctx.api.inject('/api/features')).json().features.indesign).toBeNull();
  });

  it('gives the Mac helper the package once for a ticket, without a login', async () => {
    ctx = await createTestContext(new FakeRunner());
    const p = await project('roman', 'Ona yurt');
    // Nobody else's project.
    expect((await ctx.client().inject({ method: 'POST', url: `/api/projects/${p.id}/idml/ticket` })).statusCode).toBeGreaterThanOrEqual(401);
    const t = (await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/idml/ticket` })).json();
    expect(t.url).toBe(`oversells-open://open?ticket=${t.ticket}`);
    // The helper has no cookie.
    const res = await ctx.client().inject(`/api/idml-ticket/${t.ticket}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(Object.keys(unzipSync(new Uint8Array(res.rawPayload)))).toEqual(['Ona yurt.idml']);
    // Once only; and a made-up ticket is nothing.
    expect((await ctx.client().inject(`/api/idml-ticket/${t.ticket}`)).statusCode).toBe(404);
    expect((await ctx.client().inject(`/api/idml-ticket/${'x'.repeat(32)}`)).statusCode).toBe(404);
  });

  it('packs the book and cover PDFs, pictures and a guide for CorelDRAW', async () => {
    ctx = await createTestContext(new FakeRunner());
    const p = await project('blank', 'Ona yurt');
    await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/upload?folder=rasmlar`, ...multipart([{ name: 'daryo.png', data: png(60, 40) }]) });
    // No PDF yet.
    const before = await ctx.api.inject(`/api/projects/${p.id}/coreldraw`);
    expect(before.statusCode).toBe(422);
    expect(before.json().error.code).toBe('no_pdf');
    await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/compile`, payload: { wait: true } });
    await ctx.api.inject({ method: 'PUT', url: `/api/projects/${p.id}/cover`, payload: { cover: { ...defaultCover('Ona yurt'), pages: 120 } } });
    const res = await ctx.api.inject(`/api/projects/${p.id}/coreldraw`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('(CorelDRAW).zip');
    const pkg = unzipSync(new Uint8Array(res.rawPayload));
    expect(Object.keys(pkg).sort()).toEqual([
      '.oversells',
      'OQING.txt',
      'Ona yurt - bosma uçun.pdf',
      'Ona yurt - egri chiziqli.pdf',
      'Ona yurt - muqova (CMYK).pdf',
      'Ona yurt - muqova (yordamçi çiziqlar).pdf',
      'Ona yurt - muqova.pdf',
      'Ona yurt.pdf',
      'Ranglar/Ona yurt ranglari.ase',
      'Ranglar/Ona yurt ranglari.xml',
      'Rasmlar/rasmlar/daryo.png',
      'Sahifalar/001.pdf',
      'Sahifalar/002.pdf',
      'Sahifalar/003.pdf',
      'Shriftlar/NotoSerif-Regular.ttf',
    ]);
    expect(strFromU8(pkg['Sahifalar/002.pdf']!)).toContain('page 2');
    expect(strFromU8(pkg['OQING.txt']!)).toContain('muqova (CMYK).pdf');
    expect(strFromU8(pkg['OQING.txt']!)).toContain('bosma uçun.pdf');
    // The cover's colours in the palettes, RGB and CMYK.
    const xml = strFromU8(pkg['Ranglar/Ona yurt ranglari.xml']!);
    expect(xml).toMatch(/<color cs="RGB" tints="[\d.,]+" name="Muqova: old tomoni"\/>/);
    expect(xml).toContain('name="Muqova: old tomoni (CMYK)"');
    expect(strFromU8(pkg['Ranglar/Ona yurt ranglari.ase']!.slice(0, 4))).toBe('ASEF');
    expect(strFromU8(pkg['Ona yurt - egri chiziqli.pdf']!)).toContain('curves');
    expect(strFromU8(pkg['OQING.txt']!)).toContain('egri chiziqli.pdf');
    expect(strFromU8(pkg['.oversells']!)).toBe('app=coreldraw\n');
    expect(strFromU8(pkg['OQING.txt']!)).toContain('Import text as: Text');
    // Through the Mac helper: a ticket of that kind gives the same package.
    const t = (await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/idml/ticket`, payload: { kind: 'coreldraw' } })).json();
    const viaTicket = unzipSync(new Uint8Array((await ctx.client().inject(`/api/idml-ticket/${t.ticket}`)).rawPayload));
    expect(Object.keys(viaTicket)).toContain('Ona yurt.pdf');
  });

  it('packs the fonts the compiled book uses into «Document fonts», asking the sandbox once per PDF', async () => {
    const runner = new FakeRunner();
    ctx = await createTestContext(runner);
    const p = await project('blank', 'Shriftli');
    await ctx.api.inject({ method: 'POST', url: `/api/projects/${p.id}/compile`, payload: { wait: true } });
    const res = await ctx.api.inject(`/api/projects/${p.id}/idml`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const pkg = unzipSync(new Uint8Array(res.rawPayload));
    expect(Object.keys(pkg).sort()).toEqual(['Document fonts/NotoSerif-Regular.ttf', 'Shriftli.idml']);
    expect(JSON.parse(decodeURIComponent(res.headers['x-oversells-warnings'] as string))).toEqual([{ kind: 'fontsMissing', count: 1, names: 'Palatino-Roman' }]);
    // CMR10 and CMMI10 are the formulas' fonts (the book is in Noto Serif): formulas go over as pictures.
    await ctx.api.inject(`/api/projects/${p.id}/idml`);
    expect(runner.requests.filter((r) => r.convert === 'pdf-fonts')).toHaveLength(1);
  });

  it('says which CorelDRAW the desktop app found', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'oversells-desktop-'));
    await writeFile(path.join(dir, 'coreldraw'), 'CorelDRAW 2025\n');
    ctx = await createTestContext(new FakeRunner(), { DESKTOP_STATE_DIR: dir });
    expect((await ctx.api.inject('/api/features')).json().features).toMatchObject({ indesign: null, coreldraw: 'CorelDRAW 2025' });
  });
});
