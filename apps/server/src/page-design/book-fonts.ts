import { parseFontList } from '@oversells/shared';
import type { CompileJob } from '@prisma/client';
import type { CompileService } from '../compile/compile-service.js';
import { packFiles, unpackAll } from '../compile/docker-runner.js';
import type { Storage } from '../storage/storage.js';
import { keys } from '../storage/storage.js';

type Deps = { storage: Storage; compile: CompileService };

export interface BookFonts {
  /** Font files of the book (from the TeX image; all with free licences). */
  files: Array<{ name: string; data: Buffer }>;
  /** Fonts the PDF uses that have no OpenType/TrueType file there (old Type 1 TeX fonts). */
  missing: string[];
}

/** The latest successful compile of the project, waiting for one that is running (up to 5 minutes). */
export async function latestPdfJob(compile: CompileService, projectId: string): Promise<(CompileJob & { pdfKey: string }) | null> {
  let job = await compile.latest(projectId);
  const deadline = Date.now() + 5 * 60_000;
  while (job && (job.status === 'queued' || job.status === 'running') && Date.now() < deadline) {
    job = await compile.waitForChange(projectId, job.id, job.status, 25_000);
  }
  return job?.status === 'success' && job.pdfKey ? (job as CompileJob & { pdfKey: string }) : null;
}

/**
 * The fonts the book's PDF uses, as files, found in the sandbox (PDF_FONTS_SCRIPT). Kept per
 * compile in storage, so a second export of the same PDF does not ask the sandbox again.
 * Null when the sandbox could not do it.
 */
export async function bookFonts(deps: Deps, projectId: string, job: CompileJob): Promise<BookFonts | null> {
  const dir = keys.bookFontsDir(projectId);
  const key = `${dir}/${job.id}.tar`;
  let files: Array<{ path: string; data: Buffer }> | null = null;
  try {
    if (await deps.storage.exists(key)) files = await unpackAll(await deps.storage.get(key));
  } catch {
    files = null;
  }
  if (!files) {
    const pdf = await deps.storage.get(job.pdfKey!);
    const result = await deps.compile.convert(`fonts-${projectId}-${Date.now()}`, [{ path: 'input.pdf', data: pdf }], 'pdf-fonts').catch(() => null);
    if (!result || result.status !== 'success') return null;
    files = result.files;
    try {
      await deps.storage.deletePrefix(dir);
      await deps.storage.put(key, await packFiles(files));
    } catch {
      // The cache only saves time.
    }
  }
  const list = parseFontList(files.find((f) => f.path === 'fonts.txt')?.data.toString('utf8') ?? '');
  const byName = new Map(files.filter((f) => f.path.startsWith('fonts/')).map((f) => [f.path.slice('fonts/'.length), f.data]));
  const out: BookFonts = { files: [], missing: [] };
  const seen = new Set<string>();
  for (const f of list) {
    const data = f.file ? byName.get(f.file) : undefined;
    if (!f.file || !data) {
      out.missing.push(f.name);
      continue;
    }
    if (seen.has(f.file)) continue;
    seen.add(f.file);
    out.files.push({ name: f.file, data });
  }
  return out;
}

/**
 * The book's PDF with its text as curves (PDF_OUTLINE_SCRIPT), for CorelDRAW without the fonts.
 * Kept per compile like the fonts; null when the sandbox has no Ghostscript or it failed.
 */
export async function outlinedPdf(deps: Deps, projectId: string, job: CompileJob): Promise<Buffer | null> {
  const dir = keys.outlinedPdfDir(projectId);
  const key = `${dir}/${job.id}.pdf`;
  try {
    if (await deps.storage.exists(key)) return await deps.storage.get(key);
  } catch {
    // Made again below.
  }
  const pdf = await deps.storage.get(job.pdfKey!);
  const result = await deps.compile.convert(`outline-${projectId}-${Date.now()}`, [{ path: 'input.pdf', data: pdf }], 'pdf-outline').catch(() => null);
  const out = result?.status === 'success' ? result.files.find((f) => f.path === 'outlined.pdf')?.data : undefined;
  if (!out) return null;
  try {
    await deps.storage.deletePrefix(dir);
    await deps.storage.put(key, out);
  } catch {
    // The cache only saves time.
  }
  return out;
}
