import type { PrismaClient } from '@prisma/client';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { aseFile, bookPalette, corelPaletteXml, COVER_FILE, coverGuidesTex, PAGE_DESIGN_FILE, printMarksTex, readCover, readPageDesign, type CoverSpec } from '@oversells/shared';
import type { DocManager } from '../collab/doc-manager.js';
import type { CompileService } from '../compile/compile-service.js';
import type { Storage } from '../storage/storage.js';
import { AppError } from '../errors.js';
import { bookFonts, latestPdfJob, outlinedPdf } from './book-fonts.js';

export interface CorelExport {
  /** `${name} (CorelDRAW).zip` */
  fileName: string;
  /** The project's name as a folder and file name. */
  name: string;
  data: Uint8Array;
  /** The cover was in the project but could not be compiled (the package has the book only). */
  coverFailed: boolean;
}

/**
 * The project for CorelDRAW. Its own .cdr format is closed (only CorelDRAW writes it), but
 * CorelDRAW opens a PDF as an editable document: text stays text (in the fonts installed on the
 * computer), pictures stay pictures. So the package is the book's latest PDF, the cover's PDF
 * when the project has one, the original pictures, the book's fonts (uploaded ones and the files
 * of those the PDF uses, from the TeX image), the same PDF with its text as curves (exactly like
 * the book on a computer without the fonts), every page as a PDF of its own (Sahifalar/, for
 * opening a big book a part at a time), the cover also in CMYK for print, the book for the
 * printing house (crop marks, TrimBox), the cover with its guides drawn over it, the book's
 * colours as CorelDRAW and Adobe palettes, and a short guide in Uzbek.
 * `.oversells` tells the Mac helper which program opens it.
 */
export async function buildCorelExport(
  deps: { prisma: PrismaClient; docs: DocManager; storage: Storage; compile: CompileService },
  projectId: string,
): Promise<CorelExport> {
  const project = await deps.prisma.project.findUnique({ where: { id: projectId }, include: { files: true } });
  if (!project) throw new AppError(404, 'not_found', 'Project not found');
  // The PDF of the latest compile; one still running is waited for.
  const job = await latestPdfJob(deps.compile, projectId);
  if (!job) throw new AppError(422, 'no_pdf', 'Compile the project first');
  const name = project.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'Kitob';
  const pkg: Zippable = {
    '.oversells': strToU8('app=coreldraw\n'),
    [`${name}.pdf`]: [new Uint8Array(await deps.storage.get(job.pdfKey)), { level: 6 }],
  };

  // The cover, compiled now from muqova.tex (as the «Muqova PDF» button does).
  let coverFailed = false;
  const cover = project.files.find((f) => f.path === COVER_FILE && f.kind === 'text');
  const coverSpec: CoverSpec | null = cover ? readCover(await deps.docs.getText(cover.id)) : null;
  const engine = project.compiler === 'lualatex' ? 'lualatex' : 'xelatex';
  if (cover && coverSpec !== null) {
    await deps.docs.flushProject(projectId);
    const files = await Promise.all(project.files.map(async (f) => ({ path: f.path, data: await deps.storage.get(f.storageKey) })));
    const result = await deps.compile.render(`corel-cover-${projectId}-${Date.now()}`, files, engine, COVER_FILE);
    if (result.status === 'success' && result.pdf) {
      pkg[`${name} - muqova.pdf`] = [new Uint8Array(result.pdf), { level: 6 }];
      // The same cover with every colour and picture in CMYK (Ghostscript in the sandbox), for print.
      const cmyk = await deps.compile.convert(`corel-cmyk-${projectId}-${Date.now()}`, [{ path: 'input.pdf', data: result.pdf }], 'pdf-cmyk').catch(() => null);
      const out = cmyk?.status === 'success' ? cmyk.files.find((f) => f.path === 'cmyk.pdf')?.data : undefined;
      if (out) pkg[`${name} - muqova (CMYK).pdf`] = [new Uint8Array(out), { level: 6 }];
      // The cover with its trim, bleed, folds and safe area drawn over it (for placing, not print).
      const guides = await deps.compile
        .render(`corel-guides-${projectId}-${Date.now()}`, [{ path: 'muqova.pdf', data: result.pdf }, { path: 'chiziqlar.tex', data: Buffer.from(coverGuidesTex('muqova.pdf', coverSpec), 'utf8') }], 'xelatex', 'chiziqlar.tex')
        .catch(() => null);
      if (guides?.status === 'success' && guides.pdf) pkg[`${name} - muqova (yordamçi çiziqlar).pdf`] = [new Uint8Array(guides.pdf), { level: 6 }];
    } else coverFailed = true;
  }

  // The book for the printing house: every page with crop marks around it, TrimBox set.
  const bookPdf = await deps.storage.get(job.pdfKey);
  const marked = await deps.compile
    .render(`corel-print-${projectId}-${Date.now()}`, [{ path: 'kitob.pdf', data: bookPdf }, { path: 'bosma.tex', data: Buffer.from(printMarksTex('kitob.pdf', project.name), 'utf8') }], 'xelatex', 'bosma.tex')
    .catch(() => null);
  if (marked?.status === 'success' && marked.pdf) pkg[`${name} - bosma uçun.pdf`] = [new Uint8Array(marked.pdf), { level: 6 }];

  // The book's colours (styles and cover) as palettes.
  const designFile = project.files.find((f) => f.path === PAGE_DESIGN_FILE && f.kind === 'text');
  const design = designFile ? readPageDesign(await deps.docs.getText(designFile.id)) : null;
  const palette = bookPalette(design, coverSpec);
  if (palette.length) {
    pkg[`Ranglar/${name} ranglari.xml`] = strToU8(corelPaletteXml(`${name} ranglari`, palette));
    pkg[`Ranglar/${name} ranglari.ase`] = aseFile(`${name} ranglari`, palette);
  }

  // Original pictures (to swap a low-resolution import for the full one) and uploaded fonts.
  const fonts: string[] = [];
  for (const f of project.files) {
    if (f.kind !== 'binary') continue;
    if (/\.(png|jpe?g|tiff?|pdf|eps|svg)$/i.test(f.path)) pkg[`Rasmlar/${f.path}`] = [new Uint8Array(await deps.storage.get(f.storageKey)), { level: 0 }];
    else if (/\.(otf|ttf)$/i.test(f.path)) {
      const base = f.path.slice(f.path.lastIndexOf('/') + 1);
      fonts.push(base);
      pkg[`Shriftlar/${base}`] = [new Uint8Array(await deps.storage.get(f.storageKey)), { level: 6 }];
    }
  }
  // The fonts the PDF uses, and the PDF with its text as curves.
  const book = await bookFonts(deps, projectId, job);
  for (const f of book?.files ?? []) {
    if (pkg[`Shriftlar/${f.name}`]) continue;
    fonts.push(f.name);
    pkg[`Shriftlar/${f.name}`] = [new Uint8Array(f.data), { level: 6 }];
  }
  const outlined = await outlinedPdf(deps, projectId, job);
  // Every page on its own: Sahifalar/001.pdf … (as many digits as the last page needs).
  const split = await deps.compile.convert(`corel-pages-${projectId}-${Date.now()}`, [{ path: 'input.pdf', data: bookPdf }], 'pdf-pages').catch(() => null);
  const pageFiles = (split?.status === 'success' ? split.files : [])
    .map((f) => ({ n: Number(/^p-(\d+)\.pdf$/.exec(f.path)?.[1] ?? NaN), data: f.data }))
    .filter((f) => Number.isInteger(f.n) && f.n > 0)
    .sort((a, b) => a.n - b.n);
  const digits = Math.max(3, String(pageFiles.at(-1)?.n ?? 0).length);
  for (const p of pageFiles) pkg[`Sahifalar/${String(p.n).padStart(digits, '0')}.pdf`] = [new Uint8Array(p.data), { level: 6 }];
  if (outlined) pkg[`${name} - egri chiziqli.pdf`] = [new Uint8Array(outlined), { level: 6 }];
  const main = project.files.find((f) => f.path === project.mainFile && f.kind === 'text');
  const mainFont = main ? /\\setmainfont\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/.exec(await deps.docs.getText(main.id))?.[1] : undefined;
  pkg['OQING.txt'] = strToU8(guide(name, !!pkg[`${name} - muqova.pdf`], coverFailed, fonts, mainFont ?? null, !!outlined, pageFiles.length, !!pkg[`${name} - muqova (CMYK).pdf`], {
    print: !!pkg[`${name} - bosma uçun.pdf`],
    guides: !!pkg[`${name} - muqova (yordamçi çiziqlar).pdf`],
    colours: palette.length,
  }));
  return { fileName: `${name} (CorelDRAW).zip`, name, data: zipSync(pkg), coverFailed };
}

function guide(
  name: string,
  cover: boolean,
  coverFailed: boolean,
  fonts: string[],
  mainFont: string | null,
  outlined: boolean,
  pages: number,
  cmyk: boolean,
  more: { print: boolean; guides: boolean; colours: number },
): string {
  return [
    `«${name}» — CorelDRAW uçun paket (Oversells)`,
    '',
    `1. CorelDRAW'da File → Open (Fayl → Oçiş) bilan «${name}.pdf» ni oçing.`,
    '   Import oynasida «Import text as: Text» (matnni matn qilib) ni tanlang —',
    '   şunda matnni tahrirlaş mumkin böladi. Har bir bet alohida sahifa bölib oçiladi.',
    ...(pages
      ? [
          `   Kitob katta bölsa, «Sahifalar» papkasidan kerakli betni oçing (${pages} ta bet, har biri alohida PDF):`,
          '   CorelDRAW tezroq oçadi va işlaydi.',
        ]
      : []),
    cover ? `2. Muqova: «${name} - muqova.pdf» (orqa muqova, umurtqa va old muqova bitta yoyilmada).${cmyk ? `\r\n   Bosmaxona uçun CMYK nusxasi: «${name} - muqova (CMYK).pdf».` : ''}${more.guides ? `\r\n   «${name} - muqova (yordamçi çiziqlar).pdf»: kesiş (kök), bleed (qizil), umurtqa bukilişi (puşti)\r\n   va xavfsiz hudud (yaşil) çizilgan nusxa. Narsalarni joylaştirişda qarang, bosmaga bermang.` : ''}` : coverFailed ? '2. Muqova: loyihada muqova bor, lekin kompilyatsiya bölmadi — Oversells\'da «Muqova PDF» ni tekşiring.' : '2. Muqova: loyihada muqova yöq («Sahifa» → «Muqova» bölimida yaratiş mumkin).',
    '3. «Rasmlar» papkasida rasmlarning asl fayllari: CorelDRAW PDF\'dagi rasmni',
    '   sifatini yöqotmasdan almaştiriş kerak bölsa, şulardan foydalaning.',
    fonts.length
      ? `4. Kitobning şriftlari «Shriftlar» papkasida (${fonts.join(', ')}). «CorelDRAW'da oçiş» tugmasi`
      : '4. Paketda şrift yöq (kitob PDF\'ida qayta işlatiladigan şrift fayli topilmadi).',
    ...(fonts.length
      ? [
          "   (Mac'dagi Oversells Yordamçi) ularni özi örnatadi. Qölda oçsangiz, avval ularni örnating",
          '   (Mac: ikki marta bosib «Install», Windows: öng tugma → «Install»). Ular bepul litsenziyali.',
        ]
      : []),
    `   Kitob şrifti${mainFont ? ` (${mainFont})` : ''} örnatilmagan bölsa, CorelDRAW matnni boşqa şrift bilan körsatadi.`,
    ...(outlined
      ? [
          `5. «${name} - egri chiziqli.pdf»: xuddi şu kitob, lekin matni egri çiziqqa aylantirilgan.`,
          '   Şrift kerak emas, kitobdagidek aniq körinadi; matnni tahrirlab bölmaydi. Bosmaxona yoki',
          '   yakuniy körinişni tekşiriş uçun şunisini oçing.',
        ]
      : []),
    ...(more.print
      ? [
          `6. «${name} - bosma uçun.pdf»: har bet atrofida kesiş belgilari va bet raqami, PDF'da TrimBox`,
          '   belgilangan. Bosmaxona şunday fayl söraydi.',
        ]
      : []),
    ...(more.colours
      ? [
          `7. «Ranglar» papkasida kitob va muqova ranglari (${more.colours} ta): CorelDRAW'da Window →`,
          "   Palettes → Open Palette bilan «.xml» ni, Adobe dasturlarida «.ase» ni oçing. Har rangning",
          '   CMYK nusxasi ham bor (oddiy formula bilan, bosmaxona profili biroz farq qilişi mumkin).',
        ]
      : []),
    '',
    'CorelDRAW\'ning öz .cdr formati yopiq, uni faqat CorelDRAW özi yozadi: tahrirdan keyin',
    'CorelDRAW\'da File → Save As bilan .cdr qilib saqlang.',
    '',
  ].join('\r\n');
}
