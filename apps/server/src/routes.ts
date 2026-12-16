import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { unzipSync } from 'fflate';
import { COMPILERS, SHARE_ROLES, SPELL_LANGUAGES, pdfPageSize, pdfTextToLatex, IdmlError, PageDesignError, idmlToLatex, generatePageDesignPackage, pageDesignFromWordStyles, withPageDesignPackage } from '@oversells/shared';
import { AppError, badRequest, notFound } from './errors.js';
import { babelForScript, bosmaSty, generateTest, transliterateLatex, isbnDigits, parseBank, PRINT_FORMATS, TEST_SPACES, TESTLAR_STY } from '@oversells/shared';
import { newId } from './ids.js';
import { parse } from './validation.js';
import { toCompileJobDTO, toFileDTO, toProjectDTO } from './dto.js';
import type { ProjectService } from './projects/project-service.js';
import type { FileService } from './files/file-service.js';
import type { CompileService } from './compile/compile-service.js';
import type { CompileRunner } from './compile/runner.js';
import type { Storage } from './storage/storage.js';
import type { AccessNeed, AccessService } from './access/access-service.js';
import { toShareLinkDTO, type ShareService } from './share/share-service.js';
import { toTemplateDTO, type TemplateStore } from './projects/templates.js';
import type { TemplatePreviewService } from './templates/preview-service.js';
import { requireUser } from './auth/http.js';
import type { DocManager } from './collab/doc-manager.js';
import { toVersionDTO, type VersionService } from './versions/version-service.js';
import type { CommentService } from './comments/comment-service.js';
import type { SyncTexService } from './synctex/synctex-service.js';
import type { QuotaService } from './admin/quotas.js';
import type { DesignService } from './designs/design-service.js';
import { contentDisposition, zipProject } from './projects/zip.js';
import type { BackupService } from './backups/backup-service.js';

export interface Services {
  projects: ProjectService;
  backups: BackupService;
  files: FileService;
  compile: CompileService;
  /** Null in queue mode (the compile worker service owns the sandbox). */
  runner: CompileRunner | null;
  /** Inline: the sandbox check; queue: whether a compile worker is alive. */
  compilerStatus(): Promise<{ ok: boolean; message: string }>;
  storage: Storage;
  access: AccessService;
  shares: ShareService;
  templates: TemplateStore;
  previews: TemplatePreviewService;
  docs: DocManager;
  versions: VersionService;
  comments: CommentService;
  synctex: SyncTexService;
  quotas: QuotaService;
  designs: DesignService;
  /** «Sahifa dizayni» (PAGE_DESIGN_ENABLED). */
  pageDesign: boolean;
  prisma: PrismaClient;
  maxTextFileBytes: number;
  maxUploadBytes: number;
}

const idParams = z.object({ id: z.string().min(1).max(64) });
const fileParams = idParams.extend({ fileId: z.string().min(1).max(64) });
const jobParams = idParams.extend({ jobId: z.string().min(1).max(64) });
const linkParams = idParams.extend({ linkId: z.string().min(1).max(64) });

const createProjectBody = z.object({
  name: z.string(),
  template: z.string().max(64).optional(),
  compiler: z.enum(COMPILERS).optional(),
});
const updateProjectBody = z
  .object({
    name: z.string().optional(),
    compiler: z.enum(COMPILERS).optional(),
    mainFile: z.string().optional(),
    spellLanguage: z.enum(SPELL_LANGUAGES).optional(),
  })
  .strict();

/** Headers for serving user-provided content: never sniff, never execute. */
const SAFE_CONTENT_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
};

/**
 * Share token of the request: the X-Share-Token header (API calls) or the
 * `share` query parameter (links and <img>/PDF URLs, which cannot set headers).
 */
export function shareTokenOf(req: FastifyRequest): string | null {
  const header = req.headers['x-share-token'];
  if (typeof header === 'string' && header) return header;
  const query = req.query as Record<string, unknown> | undefined;
  return typeof query?.share === 'string' && query.share ? query.share : null;
}

export async function registerRoutes(app: FastifyInstance, s: Services): Promise<void> {
  /** Checks access to the project in the route's `:id` parameter. */
  const access = (req: FastifyRequest, id: string, need: AccessNeed) =>
    s.access.require(req.user, shareTokenOf(req), id, need);

  /** Liveness (the process answers) plus the compiler state; see /api/ready for dependencies. */
  app.get('/api/health', async () => {
    const compiler = await s.compilerStatus();
    return { status: 'ok', compiler };
  });

  // --- templates (public) --------------------------------------------------

  app.get('/api/templates', async () => ({ templates: (await s.templates.list()).map(toTemplateDTO) }));

  app.get('/api/templates/:name/preview.png', async (req, reply) => {
    const { name } = parse(z.object({ name: z.string().min(1).max(64) }), req.params);
    const png = await s.previews.preview(name);
    if (!png) throw notFound('Template preview');
    reply.header('content-type', 'image/png').header('cache-control', 'public, max-age=3600');
    return reply.send(png);
  });

  // --- projects ------------------------------------------------------------

  app.get('/api/projects', async (req) => {
    const user = requireUser(req.user);
    const projects = await s.projects.list(user.id);
    return { projects: projects.map(toProjectDTO) };
  });

  // --- personal spell-check dictionary ---------------------------------------------

  const wordSchema = z.string().trim().min(1).max(100).regex(/^[\p{L}\p{M}'’‘ʻʼ`-]+$/u, 'Not a word');

  app.get('/api/me/dictionary', async (req) => {
    const user = requireUser(req.user);
    const words = await s.prisma.userWord.findMany({ where: { userId: user.id }, orderBy: { word: 'asc' } });
    return { words: words.map((w) => w.word) };
  });

  app.post('/api/me/dictionary', async (req, reply) => {
    const user = requireUser(req.user);
    const { word } = parse(z.object({ word: wordSchema }), req.body);
    if ((await s.prisma.userWord.count({ where: { userId: user.id } })) >= 5000) {
      throw badRequest('too_many_words', 'Your dictionary is full');
    }
    await s.prisma.userWord.upsert({
      where: { userId_word: { userId: user.id, word: word.normalize('NFC') } },
      create: { userId: user.id, word: word.normalize('NFC') },
      update: {},
    });
    reply.code(201);
    return { word: word.normalize('NFC') };
  });

  app.delete('/api/me/dictionary/:word', async (req, reply) => {
    const user = requireUser(req.user);
    const { word } = parse(z.object({ word: wordSchema }), req.params);
    await s.prisma.userWord.deleteMany({ where: { userId: user.id, word: word.normalize('NFC') } });
    reply.code(204);
  });

  /** Projects other people shared with the user through links they opened. */
  app.get('/api/projects/shared', async (req) => {
    const user = requireUser(req.user);
    return { projects: await s.shares.sharedWith(user) };
  });

  app.post('/api/projects', async (req, reply) => {
    const user = requireUser(req.user);
    const body = parse(createProjectBody, req.body);
    await s.quotas.assertCanCreateProject(user);
    const project = await s.projects.create(user.id, body);
    reply.code(201);
    return { project: toProjectDTO(project) };
  });

  app.get('/api/projects/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const { role } = await access(req, id, 'read');
    const project = await s.projects.getWithFiles(id);
    return { project: { ...toProjectDTO(project), files: project.files.map(toFileDTO), access: role } };
  });

  app.patch('/api/projects/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const body = parse(updateProjectBody, req.body ?? {});
    // Renaming is the owner's call; editors may change compiler and main file.
    await access(req, id, body.name !== undefined ? 'owner' : 'write');
    return { project: toProjectDTO(await s.projects.update(id, body)) };
  });

  app.delete('/api/projects/:id', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'owner');
    await s.docs.dropProject(id);
    await s.projects.delete(id);
    reply.code(204);
  });

  app.get('/api/projects/:id/download.zip', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'read');
    await s.docs.flushProject(id);
    const project = await s.projects.getWithFiles(id);
    reply
      .header('content-type', 'application/zip')
      .header('referrer-policy', 'no-referrer')
      .header('content-disposition', contentDisposition('attachment', `${project.name}.zip`));
    return reply.send(zipProject(project.files, s.storage));
  });

  // --- Word / EPUB (pandoc in the sandbox) -----------------------------------------

  /** A Word document becomes a new project: main.tex plus its pictures in media/. */
  app.post('/api/projects/import-docx', async (req, reply) => {
    const user = requireUser(req.user);
    if (!req.isMultipart()) throw badRequest('invalid_request', 'Expected multipart/form-data');
    const part = await req.file();
    if (!part) throw badRequest('no_files', 'No file was uploaded');
    const data = await part.toBuffer();
    // A .docx is a ZIP archive.
    if (!/\.docx$/i.test(part.filename) || data.subarray(0, 2).toString('latin1') !== 'PK') {
      throw badRequest('not_docx', 'Expected a Word (.docx) file');
    }
    await s.quotas.assertCanCreateProject(user);
    // With «Sahifa dizayni» on, the Word styles come along as paragraph and character styles.
    const mode = s.pageDesign ? 'docx-styles-to-latex' : 'docx-to-latex';
    const converted = await s.compile.convert(`import-${newId()}`, [{ path: 'input.docx', data }], mode);
    const main = converted.files.find((f) => f.path === 'main.tex');
    if (converted.status !== 'success' || !main) {
      throw new AppError(422, 'convert_failed', 'The Word document could not be converted');
    }
    const name = part.filename.replace(/\.docx$/i, '').trim().slice(0, 200) || 'Word';
    const files = converted.files.filter((f) => f.path !== 'styles.txt');
    if (mode === 'docx-styles-to-latex') {
      const styles = converted.files.find((f) => f.path === 'styles.txt')?.data.toString('utf8') ?? '';
      const design = pageDesignFromWordStyles(styles, name);
      const withPackage = withPageDesignPackage(main.data.toString('utf8'));
      if (withPackage !== null) main.data = Buffer.from(withPackage, 'utf8');
      files.push({ path: 'sahifa.sty', data: Buffer.from(generatePageDesignPackage(design), 'utf8') });
    }
    const project = await s.projects.create(user.id, { name, template: 'blank' });
    try {
      for (const f of files) {
        const slash = f.path.lastIndexOf('/');
        await s.files.upload(project.id, slash === -1 ? '' : f.path.slice(0, slash), f.path.slice(slash + 1), f.data, true);
      }
    } catch (err) {
      await s.projects.delete(project.id).catch(() => undefined);
      throw err;
    }
    reply.code(201);
    return { project: toProjectDTO(project) };
  });

  /** «Sahifa dizayni»: the text of a PDF (pdftotext in the sandbox) becomes a new project. */
  app.post('/api/projects/import-pdf', async (req, reply) => {
    const user = requireUser(req.user);
    if (!s.pageDesign) throw new AppError(404, 'not_found', 'Not found');
    if (!req.isMultipart()) throw badRequest('invalid_request', 'Expected multipart/form-data');
    const part = await req.file();
    if (!part) throw badRequest('no_files', 'No file was uploaded');
    const data = await part.toBuffer();
    if (!/\.pdf$/i.test(part.filename) || data.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw badRequest('not_pdf', 'Expected a PDF file');
    }
    await s.quotas.assertCanCreateProject(user);
    const converted = await s.compile.convert(`import-${newId()}`, [{ path: 'input.pdf', data }], 'pdf-to-text');
    const text = converted.files.find((f) => f.path === 'text.txt');
    if (converted.status !== 'success' || !text) throw new AppError(422, 'convert_failed', 'The PDF could not be read');
    const info = converted.files.find((f) => f.path === 'info.txt')?.data.toString('utf8') ?? '';
    const name = part.filename.replace(/\.pdf$/i, '').trim().slice(0, 200) || 'PDF';
    const result = pdfTextToLatex(text.data.toString('utf8'), name, pdfPageSize(info));
    const project = await s.projects.create(user.id, { name, template: 'blank' });
    try {
      await s.files.upload(project.id, '', 'main.tex', Buffer.from(result.mainTex, 'utf8'), true);
    } catch (err) {
      await s.projects.delete(project.id).catch(() => undefined);
      throw err;
    }
    reply.code(201);
    return { project: toProjectDTO(project), paragraphs: result.paragraphs, headings: result.headings };
  });

  /**
   * An InDesign document (.idml) becomes a new project: main.tex and sahifa.sty with its styles
   * («Sahifa dizayni»). A .zip of an InDesign package (File → Package: the .idml, Links/,
   * Document fonts/; also what «⬇ InDesign» gives) brings its pictures into rasmlar/ (placed
   * where their inline frames were) and its fonts into fonts/.
   */
  app.post('/api/projects/import-idml', async (req, reply) => {
    const user = requireUser(req.user);
    if (!s.pageDesign) throw new AppError(404, 'not_found', 'Not found');
    if (!req.isMultipart()) throw badRequest('invalid_request', 'Expected multipart/form-data');
    const part = await req.file();
    if (!part) throw badRequest('no_files', 'No file was uploaded');
    let data = await part.toBuffer();
    if (!/\.(idml|zip)$/i.test(part.filename) || data.subarray(0, 2).toString('latin1') !== 'PK') {
      throw badRequest('not_idml', 'Expected an InDesign (.idml) file');
    }
    // A package: the .idml nearest the top, pictures from Links/, fonts from Document fonts/.
    const links = new Map<string, Buffer>();
    const fonts = new Map<string, Buffer>();
    let idmlName = part.filename;
    if (/\.zip$/i.test(part.filename)) {
      let found: { name: string; bytes: Uint8Array } | null = null;
      try {
        let total = 0;
        const entries = unzipSync(new Uint8Array(data), {
          filter: (f) => {
            if (!/\.idml$/i.test(f.name) && !/(^|\/)Links\/[^/]+\.(png|jpe?g|pdf)$/i.test(f.name) && !/(^|\/)Document fonts\/[^/]+\.(otf|ttf)$/i.test(f.name)) return false;
            total += f.originalSize;
            if (total > 500 * 1024 * 1024) throw new Error('too large');
            return true;
          },
        });
        for (const [path, bytes] of Object.entries(entries)) {
          const base = path.slice(path.lastIndexOf('/') + 1);
          if (/\.idml$/i.test(path)) {
            if (!found || path.split('/').length < found.name.split('/').length) found = { name: path, bytes };
          } else if (/(^|\/)Links\//.test(path)) links.set(base, Buffer.from(bytes));
          else fonts.set(base, Buffer.from(bytes));
        }
      } catch {
        throw badRequest('not_idml', 'Not an InDesign package, or it is too large');
      }
      if (!found) throw badRequest('not_idml', 'The ZIP has no .idml file');
      data = Buffer.from(found.bytes);
      idmlName = found.name.slice(found.name.lastIndexOf('/') + 1);
    }
    // Only the XML parts, with a bound on what is unpacked.
    const parts: Record<string, string> = {};
    try {
      let total = 0;
      const entries = unzipSync(new Uint8Array(data), {
        filter: (f) => {
          if (!/\.xml$/i.test(f.name)) return false;
          total += f.originalSize;
          if (total > 100 * 1024 * 1024) throw new Error('too large');
          return true;
        },
      });
      for (const [name, bytes] of Object.entries(entries)) parts[name] = Buffer.from(bytes).toString('utf8');
    } catch {
      throw badRequest('not_idml', 'Not an IDML file, or it is too large');
    }
    const name = idmlName.replace(/\.idml$/i, '').trim().slice(0, 200) || 'InDesign';
    let result;
    try {
      result = idmlToLatex(parts, name);
    } catch (err) {
      if (err instanceof IdmlError || err instanceof PageDesignError) throw badRequest('not_idml', err.message);
      throw err;
    }
    await s.quotas.assertCanCreateProject(user);
    const project = await s.projects.create(user.id, { name, template: 'blank' });
    try {
      if (links.size || fonts.size) {
        // The package's files first, then the text again, now with the pictures' project paths.
        const placed = new Map<string, string>();
        // A file over the upload limit is left out (its picture stays listed).
        const wanted = new Set(result.links);
        for (const [file, bytes] of links) {
          if (!wanted.has(file)) continue;
          const f = await s.files.upload(project.id, 'rasmlar', file, bytes, true).catch(() => null);
          if (f) placed.set(file, f.path);
        }
        for (const [file, bytes] of fonts) await s.files.upload(project.id, 'fonts', file, bytes, true).catch(() => null);
        result = idmlToLatex(parts, name, { picture: (n) => placed.get(n) ?? null });
      }
      await s.files.upload(project.id, '', 'main.tex', Buffer.from(result.mainTex, 'utf8'), true);
      await s.files.upload(project.id, '', 'sahifa.sty', Buffer.from(result.sahifaSty, 'utf8'), true);
    } catch (err) {
      await s.projects.delete(project.id).catch(() => undefined);
      throw err;
    }
    reply.code(201);
    return { project: toProjectDTO(project), warnings: result.warnings, pictures: [...links.keys()].filter((n) => result.links.includes(n)).length, fonts: fonts.size };
  });

  app.get('/api/projects/:id/export/:format', async (req, reply) => {
    const { id, format } = parse(z.object({ id: z.string().min(1).max(64), format: z.enum(['docx', 'epub']) }), req.params);
    await access(req, id, 'read');
    await s.docs.flushProject(id);
    const project = await s.projects.getWithFiles(id);
    const files = await Promise.all(project.files.map(async (f) => ({ path: f.path, data: await s.storage.get(f.storageKey) })));
    const mode = format === 'docx' ? 'latex-to-docx' : 'latex-to-epub';
    const converted = await s.compile.convert(`export-${newId()}`, files, mode, project.mainFile);
    const out = converted.files.find((f) => f.path === `output.${format}`);
    if (converted.status !== 'success' || !out) {
      throw new AppError(422, 'convert_failed', 'The project could not be converted');
    }
    reply
      .header('content-type', format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/epub+zip')
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', contentDisposition('attachment', `${project.name}.${format}`));
    return reply.send(out.data);
  });

  // --- tests from a question bank ---------------------------------------------------

  /** Writes test.tex (variants, answer sheet, key) and testlar.sty from a bank file; test.tex becomes the main file. */
  app.post('/api/projects/:id/test', async (req) => {
    const { id } = parse(idParams, req.params);
    const body = parse(
      z.object({
        bank: z.string().min(1).max(500),
        title: z.string().trim().max(200).default(''),
        variants: z.number().int().min(1).max(26).default(4),
        shuffleQuestions: z.boolean().default(true),
        shuffleOptions: z.boolean().default(true),
        answerSheet: z.boolean().default(true),
        answerKey: z.boolean().default(true),
        seed: z.number().int().min(0).max(2 ** 31).optional(),
        space: z.enum(TEST_SPACES).default('none'),
        // A link for a QR code on the answer sheet.
        qrUrl: z.string().trim().max(500).regex(/^(https?:\/\/|tg:\/\/)\S+$/).optional().or(z.literal('')),
      }),
      req.body,
    );
    await access(req, id, 'write');
    const project = await s.projects.getWithFiles(id);
    const bank = project.files.find((f) => f.path === body.bank && f.kind === 'text');
    if (!bank) throw notFound('Question bank');
    const { questions, problems } = parseBank(await s.docs.getText(bank.id));
    if (questions.length === 0) throw new AppError(422, 'no_questions', 'The file has no usable \\begin{savol} questions');
    const test = generateTest(questions, {
      ...body,
      seed: body.seed ?? Math.floor(Math.random() * 2 ** 31),
      design: project.files.some((f) => f.path === 'dizayn.sty'),
    });
    const write = async (path: string, text: string) => {
      const existing = project.files.find((f) => f.path === path);
      return existing ? s.files.saveText(id, existing.id, text) : s.files.createText(id, path, text);
    };
    await write('testlar.sty', TESTLAR_STY);
    const file = await write('test.tex', test.tex);
    const updated = await s.projects.update(id, { mainFile: 'test.tex' });
    await s.projects.touch(id);
    return { questions: questions.length, problems, key: test.key, file: toFileDTO(file), project: toProjectDTO(updated) };
  });

  // --- print settings (bosma.sty) ---------------------------------------------------

  const PRINT_LINE = '\\usepackage{bosma} % Bosmaxona sozlamalari (bosma.sty)';
  /** Loads bosma.sty right after \\documentclass, or removes that line. */
  const setPrintLine = async (projectId: string, on: boolean) => {
    const project = await s.projects.getWithFiles(projectId);
    const main = project.files.find((f) => f.path === project.mainFile && f.kind === 'text');
    if (!main) return false;
    const text = await s.docs.getText(main.id);
    const loads = /^[^%\n]*\\usepackage\s*(\[[^\]]*\])?\s*\{bosma\}.*\n?/m;
    let next: string | null = null;
    if (on && !loads.test(text)) {
      const m = /^[ \t]*\\documentclass(\[[^\]]*\])?\{[^}]*\}.*$/m.exec(text);
      if (m) next = `${text.slice(0, m.index + m[0].length)}\n${PRINT_LINE}${text.slice(m.index + m[0].length)}`;
    } else if (!on && loads.test(text)) {
      next = text.replace(loads, '');
    }
    return next === null ? false : s.docs.setText(main.id, next);
  };

  app.post('/api/projects/:id/print', async (req) => {
    const { id } = parse(idParams, req.params);
    const body = parse(
      z.object({
        format: z.enum(PRINT_FORMATS.map((f) => f.id) as [string, ...string[]]),
        marks: z.boolean(),
        cmyk: z.boolean(),
        isbn: z.string().trim().max(30).optional(),
      }),
      req.body,
    );
    await access(req, id, 'write');
    if (body.isbn && !isbnDigits(body.isbn)) throw badRequest('invalid_isbn', 'Not a valid ISBN-13');
    const project = await s.projects.getWithFiles(id);
    const sty = bosmaSty({ ...body, isbn: body.isbn || undefined });
    const existing = project.files.find((f) => f.path === 'bosma.sty');
    const file = existing ? await s.files.saveText(id, existing.id, sty) : await s.files.createText(id, 'bosma.sty', sty);
    const mainChanged = await setPrintLine(id, true);
    await s.projects.touch(id);
    return { file: toFileDTO(file), mainChanged };
  });

  app.delete('/api/projects/:id/print', async (req) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'write');
    const mainChanged = await setPrintLine(id, false);
    await s.projects.touch(id);
    return { mainChanged };
  });

  // --- Latin <-> Cyrillic <-> the new letters (Ö Ğ Ş Ç) ---------------------------------

  /** Changes the script of every .tex file; a named version is kept first, so it can be undone. */
  app.post('/api/projects/:id/transliterate', async (req) => {
    const user = requireUser(req.user);
    const { id } = parse(idParams, req.params);
    const { to } = parse(z.object({ to: z.enum(['latn', 'cyrl', 'yangi']) }), req.body);
    await access(req, id, 'write');
    await s.docs.flushProject(id);
    const label = { cyrl: 'Kirillga oʻtkazishdan oldin', latn: 'Lotinga oʻtkazishdan oldin', yangi: 'Ö Ğ Ş Ç harflariga oʻtkazishdan oldin' }[to];
    await s.versions.snapshot(id, 'named', label, user);
    const project = await s.projects.getWithFiles(id);
    let changed = 0;
    for (const f of project.files) {
      if (f.kind !== 'text' || !/\.(tex|ltx)$/i.test(f.path)) continue;
      const text = await s.docs.getText(f.id);
      // A Cyrillic project goes to Latin before the new letters.
      let next = to === 'yangi' && project.spellLanguage === 'uz-cyrl' ? transliterateLatex(text, 'latn') : text;
      next = transliterateLatex(next, to);
      if (f.path === project.mainFile) next = babelForScript(next, to);
      if (next !== text && (await s.docs.setText(f.id, next))) changed++;
    }
    const lang = ({ cyrl: 'uz-cyrl', latn: 'uz-latn', yangi: 'uz-yangi' } as const)[to];
    await s.projects.update(id, { spellLanguage: lang });
    // The design's titles (Mashqlar / Maşqlar / Машқлар) follow the script.
    if (project.designId) {
      await s.designs.apply(id, project.designId, lang, user, s.files, s.docs).catch(() => undefined);
    }
    await s.projects.touch(id);
    return { changed };
  });

  // --- backups ---------------------------------------------------------------------------

  app.get('/api/backups/status', async (req) => {
    requireUser(req.user);
    const list = await s.backups.list();
    return { auto: s.backups.autoEnabled, last: list[0] ?? null, count: list.length };
  });

  /** All of the user's own projects in one ZIP (with a manifest, for restoring). */
  app.get('/api/backups/mine.zip', async (req, reply) => {
    const user = requireUser(req.user);
    const projects = await s.backups.userProjects(user);
    for (const p of projects) await s.docs.flushProject(p.id);
    const day = new Date().toISOString().slice(0, 10);
    reply
      .header('content-type', 'application/zip')
      .header('referrer-policy', 'no-referrer')
      .header('content-disposition', contentDisposition('attachment', `oversells-zaxira-${day}.zip`));
    return reply.send(s.backups.zip(await s.backups.userProjects(user)));
  });

  /** A backup ZIP (or one project's ZIP) becomes new projects. */
  app.post('/api/backups/restore', async (req, reply) => {
    const user = requireUser(req.user);
    if (!req.isMultipart()) throw badRequest('invalid_request', 'Expected multipart/form-data');
    // Backups hold many projects: a larger limit than single uploads.
    const part = await req.file({ limits: { fileSize: s.maxUploadBytes * 20 } });
    if (!part) throw badRequest('no_files', 'No file was uploaded');
    const data = await part.toBuffer();
    const created = await s.backups.restore(user, data, part.filename, () => s.quotas.assertCanCreateProject(user));
    reply.code(201);
    return { projects: created.map(toProjectDTO) };
  });

  // --- share links (owner only) ----------------------------------------------

  app.get('/api/projects/:id/share-links', async (req) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'owner');
    return { links: (await s.shares.list(id)).map(toShareLinkDTO) };
  });

  app.post('/api/projects/:id/share-links', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const body = parse(z.object({ role: z.enum(SHARE_ROLES) }), req.body);
    await access(req, id, 'owner');
    const link = await s.shares.create(id, body.role, requireUser(req.user));
    reply.code(201);
    return { link: toShareLinkDTO(link) };
  });

  app.delete('/api/projects/:id/share-links/:linkId', async (req, reply) => {
    const { id, linkId } = parse(linkParams, req.params);
    await access(req, id, 'owner');
    const token = await s.shares.revoke(id, linkId);
    // Live editing sessions opened with this link end now.
    s.docs.closeConnections({ shareToken: token }, 4403, 'share link revoked');
    reply.code(204);
  });

  /** Opening a share link: tells the client which project and role it grants. */
  app.get('/api/share/:token', async (req) => {
    const { token } = parse(z.object({ token: z.string().min(1).max(64) }), req.params);
    return { share: await s.shares.resolve(token, req.user) };
  });

  // --- files ---------------------------------------------------------------

  app.post('/api/projects/:id/files', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const body = parse(z.object({ path: z.string(), content: z.string().optional() }), req.body);
    await access(req, id, 'write');
    const file = await s.files.createText(id, body.path, body.content ?? '');
    await s.projects.touch(id);
    reply.code(201);
    return { file: toFileDTO(file) };
  });

  app.post('/api/projects/:id/upload', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const query = parse(
      z.object({ folder: z.string().optional(), overwrite: z.enum(['true', 'false', '1', '0']).optional() }),
      req.query,
    );
    await access(req, id, 'write');
    if (!req.isMultipart()) throw badRequest('invalid_request', 'Expected multipart/form-data');
    const overwrite = query.overwrite === 'true' || query.overwrite === '1';
    const uploaded = [];
    for await (const part of req.files()) {
      const data = await part.toBuffer(); // throws when larger than the multipart fileSize limit
      uploaded.push(await s.files.upload(id, query.folder ?? '', part.filename, data, overwrite));
    }
    if (uploaded.length === 0) throw badRequest('no_files', 'No files were uploaded');
    await s.projects.touch(id);
    reply.code(201);
    return { files: uploaded.map(toFileDTO) };
  });

  app.get('/api/projects/:id/files/:fileId', async (req, reply) => {
    const { id, fileId } = parse(fileParams, req.params);
    await access(req, id, 'read');
    const { file, data } = await s.files.read(id, fileId);
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    reply
      .headers(SAFE_CONTENT_HEADERS)
      .header('content-type', file.kind === 'text' ? 'text/plain; charset=utf-8' : file.mimeType)
      .header('content-disposition', contentDisposition('inline', name));
    return reply.send(data);
  });

  app.put(
    '/api/projects/:id/files/:fileId/content',
    { bodyLimit: s.maxTextFileBytes * 2 + 64 * 1024 },
    async (req) => {
      const { id, fileId } = parse(fileParams, req.params);
      const body = parse(z.object({ content: z.string() }), req.body);
      await access(req, id, 'write');
      const file = await s.files.saveText(id, fileId, body.content);
      await s.projects.touch(id);
      return { file: toFileDTO(file) };
    },
  );

  app.patch('/api/projects/:id/files/:fileId', async (req) => {
    const { id, fileId } = parse(fileParams, req.params);
    const body = parse(z.object({ path: z.string() }), req.body);
    await access(req, id, 'write');
    const file = await s.files.move(id, fileId, body.path);
    await s.projects.touch(id);
    return { file: toFileDTO(file) };
  });

  app.delete('/api/projects/:id/files/:fileId', async (req, reply) => {
    const { id, fileId } = parse(fileParams, req.params);
    await access(req, id, 'write');
    await s.files.delete(id, fileId);
    await s.projects.touch(id);
    reply.code(204);
  });

  app.post('/api/projects/:id/folders/rename', async (req) => {
    const { id } = parse(idParams, req.params);
    const body = parse(z.object({ from: z.string(), to: z.string() }), req.body);
    await access(req, id, 'write');
    const moved = await s.files.renameFolder(id, body.from, body.to);
    await s.projects.touch(id);
    return { moved };
  });

  app.delete('/api/projects/:id/folders', async (req) => {
    const { id } = parse(idParams, req.params);
    const { path } = parse(z.object({ path: z.string() }), req.query);
    await access(req, id, 'write');
    const deleted = await s.files.deleteFolder(id, path);
    await s.projects.touch(id);
    return { deleted };
  });

  // --- comments (viewers read, editors and owner write) ---------------------------

  const commentParams = idParams.extend({ commentId: z.string().min(1).max(64) });

  /** Who has which file open right now (dots in the file tree). */
  app.get('/api/projects/:id/presence', async (req) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'read');
    return { files: s.docs.presence(id) };
  });

  app.get('/api/projects/:id/comments', async (req) => {
    const { id } = parse(idParams, req.params);
    const { fileId } = parse(z.object({ fileId: z.string().max(64).optional() }), req.query);
    await access(req, id, 'read');
    return { comments: await s.comments.list(id, fileId) };
  });

  app.post('/api/projects/:id/comments', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const body = parse(
      z.object({ fileId: z.string().max(64), anchorStart: z.string(), anchorEnd: z.string(), body: z.string() }),
      req.body,
    );
    await access(req, id, 'write');
    reply.code(201);
    return { comment: await s.comments.create(id, requireUser(req.user), body) };
  });

  app.post('/api/projects/:id/comments/:commentId/replies', async (req, reply) => {
    const { id, commentId } = parse(commentParams, req.params);
    const body = parse(z.object({ body: z.string() }), req.body);
    await access(req, id, 'write');
    reply.code(201);
    return { comment: await s.comments.reply(id, requireUser(req.user), commentId, body.body) };
  });

  app.patch('/api/projects/:id/comments/:commentId', async (req) => {
    const { id, commentId } = parse(commentParams, req.params);
    const body = parse(z.object({ resolved: z.boolean() }), req.body);
    await access(req, id, 'write');
    return { comment: await s.comments.setResolved(id, requireUser(req.user), commentId, body.resolved) };
  });

  app.delete('/api/projects/:id/comments/:commentId', async (req, reply) => {
    const { id, commentId } = parse(commentParams, req.params);
    const { role } = await access(req, id, 'write');
    await s.comments.delete(id, requireUser(req.user), commentId, role === 'owner');
    reply.code(204);
  });

  // --- versions (viewers read, editors and owner save and restore) -----------------

  const versionParams = idParams.extend({ versionId: z.string().min(1).max(64) });

  app.get('/api/projects/:id/versions', async (req) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'read');
    return { versions: (await s.versions.list(id)).map(toVersionDTO) };
  });

  app.post('/api/projects/:id/versions', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const body = parse(z.object({ name: z.string().trim().min(1).max(200) }), req.body);
    await access(req, id, 'write');
    const version = await s.versions.snapshot(id, 'named', body.name, requireUser(req.user));
    reply.code(201);
    return { version: toVersionDTO(version!) };
  });

  /** Current text of all text files, for comparing with a version. */
  app.get('/api/projects/:id/versions/current', async (req) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'read');
    return { version: null, files: await s.versions.currentFiles(id) };
  });

  app.get('/api/projects/:id/versions/:versionId', async (req) => {
    const { id, versionId } = parse(versionParams, req.params);
    await access(req, id, 'read');
    return s.versions.content(id, versionId);
  });

  app.post('/api/projects/:id/versions/:versionId/restore', async (req) => {
    const { id, versionId } = parse(versionParams, req.params);
    await access(req, id, 'write');
    const version = await s.versions.restore(id, versionId, requireUser(req.user), s.files);
    await s.projects.touch(id);
    return { version: toVersionDTO(version) };
  });

  // --- compile (viewers may compile and download) ------------------------------

  app.post('/api/projects/:id/compile', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const body = parse(
      z.object({
        wait: z.boolean().optional(),
        // Only the chapter around this line of this file.
        preview: z.object({ file: z.string().min(1).max(255), line: z.number().int().min(1).max(10_000_000) }).optional(),
      }),
      req.body ?? {},
    );
    await access(req, id, 'read');
    const { job, done } = await s.compile.request(id, body.preview);
    if (body.wait) {
      return { job: toCompileJobDTO(await done) };
    }
    reply.code(202);
    return { job: toCompileJobDTO(job) };
  });

  app.get('/api/projects/:id/compile/latest', async (req) => {
    const { id } = parse(idParams, req.params);
    await access(req, id, 'read');
    const job = await s.compile.latest(id);
    return { job: job ? toCompileJobDTO(job) : null };
  });

  // ?wait=<seconds>&status=<known status>: long polling, answers as soon as the status changes.
  app.get('/api/projects/:id/compile/:jobId', async (req) => {
    const { id, jobId } = parse(jobParams, req.params);
    const q = parse(
      z.object({ wait: z.coerce.number().min(0).max(30).optional(), status: z.string().max(20).optional() }),
      req.query,
    );
    await access(req, id, 'read');
    const job =
      q.wait && q.status
        ? await s.compile.waitForChange(id, jobId, q.status, q.wait * 1000)
        : await s.compile.get(id, jobId);
    return { job: toCompileJobDTO(job) };
  });

  app.get('/api/projects/:id/compile/:jobId/output.pdf', async (req, reply) => {
    const { id, jobId } = parse(jobParams, req.params);
    const { download } = parse(z.object({ download: z.string().optional() }), req.query);
    const { project } = await access(req, id, 'read');
    const job = await s.compile.get(id, jobId);
    if (!job.pdfKey) throw badRequest('no_pdf', 'This compile did not produce a PDF');
    // Generated by our compiler, so no CSP sandbox (it would block browser PDF viewers).
    reply
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .header('content-type', 'application/pdf')
      .header(
        'content-disposition',
        contentDisposition(download ? 'attachment' : 'inline', `${project.name}.pdf`),
      );
    return reply.send(await s.storage.getStream(job.pdfKey));
  });

  // --- SyncTeX: source <-> PDF -------------------------------------------------

  app.get('/api/projects/:id/compile/:jobId/synctex/code', async (req) => {
    const { id, jobId } = parse(jobParams, req.params);
    const q = parse(z.object({ file: z.string().min(1).max(255), line: z.coerce.number().int().min(1) }), req.query);
    await access(req, id, 'read');
    const result = await s.synctex.forward(await s.compile.get(id, jobId), q.file, q.line);
    if (!result) throw notFound('Position');
    return { position: result };
  });

  app.get('/api/projects/:id/compile/:jobId/synctex/pdf', async (req) => {
    const { id, jobId } = parse(jobParams, req.params);
    const q = parse(
      z.object({ page: z.coerce.number().int().min(1), x: z.coerce.number(), y: z.coerce.number() }),
      req.query,
    );
    await access(req, id, 'read');
    const result = await s.synctex.reverse(await s.compile.get(id, jobId), q.page, q.x, q.y);
    if (!result) throw notFound('Position');
    return { source: result };
  });

  app.get('/api/projects/:id/compile/:jobId/output.log', async (req, reply) => {
    const { id, jobId } = parse(jobParams, req.params);
    await access(req, id, 'read');
    const job = await s.compile.get(id, jobId);
    if (!job.logKey) throw badRequest('no_log', 'No log available for this compile');
    reply.headers(SAFE_CONTENT_HEADERS).header('content-type', 'text/plain; charset=utf-8');
    return reply.send(await s.storage.getStream(job.logKey));
  });
}
