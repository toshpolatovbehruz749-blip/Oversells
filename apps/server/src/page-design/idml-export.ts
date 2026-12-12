import type { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { strToU8, zipSync, type Zippable } from 'fflate';
import {
  PAGE_DESIGN_FILE,
  graphicsDocument,
  imageInfo,
  latexToBlocks,
  pageSetupFromLatex,
  pagesFromLog,
  projectToIdml,
  readPageDesign,
  bookPalette,
  readCover,
  COVER_FILE,
  snippetSizes,
  type IdmlExportWarning,
  type IdmlGraphic,
  type IdmlPicture,
} from '@oversells/shared';
import type { DocManager } from '../collab/doc-manager.js';
import type { CompileService } from '../compile/compile-service.js';
import type { Storage } from '../storage/storage.js';
import { AppError } from '../errors.js';
import { bookFonts } from './book-fonts.js';
import { keys } from '../storage/storage.js';

export interface IdmlExport {
  /** `${name}.idml`, or `${name} (InDesign).zip` with the .idml, its Links/ and Document fonts/. */
  fileName: string;
  contentType: string;
  data: Uint8Array;
  /** The .idml alone (for opening it next to its pictures on this computer). */
  idml: Uint8Array;
  /** Pictures and fonts that go next to the .idml: path in the package → content. */
  extras: Record<string, Uint8Array>;
  idmlName: string;
  pages: number;
  warnings: IdmlExportWarning[];
}

/** TeX maths fonts (Computer Modern maths, AMS symbols, Euler, Latin Modern Math and the like). */
const MATH_FONT = /^(CM(MI|SY|EX|BSY|MIB)\d+|MSAM\d+|MSBM\d+|EU[FRSX][A-Z]?\d+|RSFS\d+|LMMath|.*Math(-|$))/i;

const PICTURE_EXT = ['', '.png', '.jpg', '.jpeg', '.pdf', '.PNG', '.JPG', '.JPEG'];

/**
 * The project as InDesign IDML: main.tex with its \input files and the sahifa.sty model.
 * Pictures it uses are linked as Links/<name> next to the .idml (InDesign finds them there),
 * uploaded fonts and the fonts the compiled PDF uses (their files from the TeX image) go into
 * «Document fonts», which InDesign activates for the document.
 * Formulas and drawings are set by LaTeX with the book's preamble into Links/formulalar.pdf
 * (a page each) and placed inline; when that compile fails they stay text (warned).
 */
export async function buildIdmlExport(
  deps: { prisma: PrismaClient; docs: DocManager; storage: Storage; compile: CompileService },
  projectId: string,
): Promise<IdmlExport> {
  await deps.docs.flushProject(projectId);
  const project = await deps.prisma.project.findUnique({ where: { id: projectId }, include: { files: true } });
  if (!project) throw new AppError(404, 'not_found', 'Project not found');
  const files = new Map(project.files.map((f) => [f.path, f]));
  const main = files.get(project.mainFile);
  if (!main || main.kind !== 'text') throw new AppError(422, 'no_main_file', 'The project has no main .tex file');
  const texts = new Map<string, string>();
  for (const f of project.files) if (f.kind === 'text' && /\.(tex|sty|ltx)$/i.test(f.path)) texts.set(f.path, await deps.docs.getText(f.id));
  const mainTex = texts.get(main.path)!;
  const dir = main.path.includes('/') ? main.path.slice(0, main.path.lastIndexOf('/') + 1) : '';
  const design = texts.has(PAGE_DESIGN_FILE) ? readPageDesign(texts.get(PAGE_DESIGN_FILE)!) : null;
  // bosma.sty (print format) sets the page size through \PassOptionsToPackage{…}{geometry}.
  const setup = pageSetupFromLatex(`${texts.get('bosma.sty') ?? ''}\n${mainTex}`);

  let pages: number | null = null;
  const job = await deps.compile.latest(projectId);
  if (job?.status === 'success' && job.logKey) pages = pagesFromLog((await deps.storage.get(job.logKey)).toString('utf8'));

  // Pictures: the file as written, or with an image extension; relative to the main file or the project.
  const links = new Map<string, { name: string; data: Uint8Array }>();
  const taken = new Set<string>();
  const pictureCache = new Map<string, IdmlPicture | null>();
  const pictures = new Map<string, Uint8Array>();
  for (const f of project.files) if (f.kind === 'binary' && /\.(png|jpe?g|pdf)$/i.test(f.path)) pictures.set(f.path, new Uint8Array());
  const findPicture = (written: string): string | null => {
    const clean = written.replace(/^\.\//, '');
    for (const base of [dir + clean, clean]) for (const ext of PICTURE_EXT) if (pictures.has(base + ext)) return base + ext;
    return null;
  };
  // Formulas and drawings: one PDF, a page each (cached by its source).
  const graphics = await setGraphics(deps, project, dir, mainTex, read);

  const wanted = new Set<string>();
  // First pass: which pictures are used (the export calls picture() while it writes the story).
  projectToIdml({ title: project.name, mainTex, readFile: read, design, page: setup, pages, picture: (p) => (wanted.add(p), null) });
  for (const written of wanted) {
    const path = findPicture(written);
    if (!path) {
      pictureCache.set(written, null);
      continue;
    }
    const data = new Uint8Array(await deps.storage.get(files.get(path)!.storageKey));
    const info = imageInfo(data);
    if (!info) {
      pictureCache.set(written, null);
      continue;
    }
    let name = path.slice(path.lastIndexOf('/') + 1);
    if (taken.has(name)) name = path.replace(/\//g, '_');
    taken.add(name);
    links.set(path, { name, data });
    pictureCache.set(written, { ...info, uri: `file:Links/${encodeURI(name)}` });
  }
  const result = projectToIdml({
    title: project.name,
    mainTex,
    readFile: read,
    design,
    page: setup,
    pages,
    picture: (p) => pictureCache.get(p) ?? null,
    // Swatches named after their styles, and the cover's colours too.
    colours: bookPalette(design, texts.has(COVER_FILE) ? readCover(texts.get(COVER_FILE)!) : null),
    ...(graphics ? { graphic: (i: number) => graphics.list[i] ?? null } : {}),
  });

  const idml = zipParts(result.parts);
  const extras: Record<string, Uint8Array> = {};
  for (const { name, data } of links.values()) extras[`Links/${name}`] = data;
  if (graphics) extras[`Links/${GRAPHICS_PDF}`] = graphics.pdf;
  for (const f of project.files) {
    if (f.kind === 'binary' && /\.(otf|ttf)$/i.test(f.path)) extras[`Document fonts/${f.path.slice(f.path.lastIndexOf('/') + 1)}`] = new Uint8Array(await deps.storage.get(f.storageKey));
  }
  // The fonts the book is set in, from the last compile (an uploaded one of the same name wins).
  const warnings = [...result.warnings];
  if (job?.status === 'success' && job.pdfKey) {
    const fonts = await bookFonts(deps, projectId, job);
    for (const f of fonts?.files ?? []) extras[`Document fonts/${f.name}`] ??= new Uint8Array(f.data);
    const uploaded = new Set(project.files.filter((f) => /\.(otf|ttf)$/i.test(f.path)).map((f) => f.path.replace(/^.*\//, '').replace(/\.(otf|ttf)$/i, '').toLowerCase()));
    // Fonts of formulas do not matter: formulas go over as pictures (and as text in the book's font when not).
    const textFontSet = /\\setmainfont/.test(mainTex);
    const missing = (fonts?.missing ?? []).filter(
      (n) => !uploaded.has(n.toLowerCase()) && !MATH_FONT.test(n) && !(textFontSet && /^CM(R|BX|TI|SL|TT|SS|CSC)\d+$/i.test(n)),
    );
    if (missing.length) warnings.push({ kind: 'fontsMissing', count: missing.length, names: missing.join(', ') });
  } else warnings.push({ kind: 'fontsNeedPdf' });
  const safe = project.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'Kitob';
  const idmlName = `${safe}.idml`;
  if (!Object.keys(extras).length) {
    return { fileName: idmlName, contentType: 'application/vnd.adobe.indesign-idml-package', data: idml, idml, extras, idmlName, pages: result.pages, warnings };
  }
  const pkg: Zippable = { [idmlName]: [idml, { level: 0 }] };
  for (const [path, data] of Object.entries(extras)) pkg[path] = [data, { level: /\.(png|jpe?g)$/i.test(path) ? 0 : 6 }];
  return {
    fileName: `${safe} (InDesign).zip`,
    contentType: 'application/zip',
    data: zipSync(pkg),
    idml,
    extras,
    idmlName,
    pages: result.pages,
    warnings,
  };

  function read(path: string): string | null {
    const p = path.replace(/^\.\//, '');
    return texts.get(dir + p) ?? texts.get(p) ?? null;
  }
}

/** An .idml: a ZIP whose first entry is the uncompressed `mimetype`. */
export function zipParts(parts: Record<string, string>): Uint8Array {
  const z: Zippable = { mimetype: [strToU8(parts.mimetype ?? 'application/vnd.adobe.indesign-idml-package'), { level: 0 }] };
  for (const [path, text] of Object.entries(parts)) if (path !== 'mimetype') z[path] = [strToU8(text), { level: 6 }];
  return zipSync(z);
}

const GRAPHICS_PDF = 'formulalar.pdf';

/**
 * Sets the formulas and drawings of the book with LaTeX in the sandbox (graphics-doc.ts): the
 * PDF and the place of each on the baseline. Kept in storage under the hash of its source, so
 * exporting again without changes does not compile again. Null when there are none or the
 * compile failed (the export then keeps them as text).
 */
async function setGraphics(
  deps: { storage: Storage; compile: CompileService },
  project: { id: string; compiler: string; files: Array<{ path: string; kind: string; storageKey: string }> },
  dir: string,
  mainTex: string,
  read: (path: string) => string | null,
): Promise<{ pdf: Uint8Array; list: Array<IdmlGraphic | null> } | null> {
  const snippets = latexToBlocks(mainTex, read, { graphics: true }).graphics ?? [];
  if (!snippets.length) return null;
  const tex = graphicsDocument(mainTex, snippets);
  const compiler = project.compiler === 'lualatex' ? 'lualatex' : 'xelatex';
  const hash = createHash('sha256').update(`${compiler}\n${tex}`).digest('hex').slice(0, 32);
  const pdfKey = `${keys.idmlGraphicsDir(project.id)}/${hash}.pdf`;
  const sizesKey = `${keys.idmlGraphicsDir(project.id)}/${hash}.json`;
  let pdf: Buffer | null = null;
  let sizes: ReturnType<typeof snippetSizes> | null = null;
  try {
    if ((await deps.storage.exists(pdfKey)) && (await deps.storage.exists(sizesKey))) {
      pdf = await deps.storage.get(pdfKey);
      sizes = JSON.parse((await deps.storage.get(sizesKey)).toString('utf8')) as ReturnType<typeof snippetSizes>;
    }
  } catch {
    pdf = null;
  }
  if (!pdf || !sizes) {
    const mainFile = `${dir}oversells-formulalar.tex`;
    const files = await Promise.all(
      project.files.filter((f) => f.path !== mainFile).map(async (f) => ({ path: f.path, data: await deps.storage.get(f.storageKey) })),
    );
    files.push({ path: mainFile, data: Buffer.from(tex, 'utf8') });
    const result = await deps.compile.render(`idml-graphics-${project.id}-${Date.now()}`, files, compiler, mainFile).catch(() => null);
    if (!result || result.status !== 'success' || !result.pdf) return null;
    pdf = result.pdf;
    sizes = snippetSizes(result.log, snippets.length);
    if (!sizes.some(Boolean)) return null;
    try {
      await deps.storage.deletePrefix(keys.idmlGraphicsDir(project.id));
      await deps.storage.put(pdfKey, pdf);
      await deps.storage.put(sizesKey, Buffer.from(JSON.stringify(sizes), 'utf8'));
    } catch {
      // The cache only saves time.
    }
  }
  const uri = `file:Links/${GRAPHICS_PDF}`;
  const list = sizes.map((s, i) => (s && s.width > 0 ? { uri, page: i + 1, width: s.width, height: s.height, depth: s.depth } : null));
  return { pdf: new Uint8Array(pdf), list };
}
