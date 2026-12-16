import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { BankQuestion, Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { bankEntries, bankSource, MAX_BANK_QUESTIONS, plainQuestion, type BankEntry, type BankMeta, type BankQuestionDTO } from '@oversells/shared';
import { requireUser } from '../auth/http.js';
import { AppError } from '../errors.js';
import { parse } from '../validation.js';

/**
 * The personal question bank: questions (\begin{savol}) a teacher keeps outside projects,
 * with a topic, grade and difficulty; searched, edited, imported from a file in bulk and put
 * back into projects by the editor.
 */

const metaSchema = {
  topic: z.string().trim().max(120).optional(),
  grade: z.number().int().min(1).max(11).nullable().optional(),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable().optional(),
};

const hashOf = (body: string) => createHash('sha1').update(body.replace(/\s+/g, ' ').trim()).digest('hex');

export function toBankDTO(q: BankQuestion): BankQuestionDTO {
  const meta: BankMeta = { topic: q.topic, grade: q.grade, difficulty: (q.difficulty as BankMeta['difficulty']) ?? null };
  return {
    id: q.id,
    source: bankSource(q.body, meta),
    text: q.text,
    ...meta,
    options: q.options,
    hasParams: q.hasParams,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
  };
}

/** One question of the given LaTeX, or a 422 that says what is wrong with it. */
function single(source: string): BankEntry {
  const { entries, problems } = bankEntries(source);
  if (entries.length !== 1) {
    const p = problems[0];
    throw new AppError(
      422,
      p ? `bank_${p.code}` : 'bank_not_one',
      p?.message ?? (entries.length === 0 ? 'Write one \\begin{savol} ... \\end{savol} question' : 'Only one question at a time'),
    );
  }
  return entries[0]!;
}

function data(entry: BankEntry, meta: Partial<BankMeta>) {
  return {
    body: entry.body,
    text: plainQuestion(entry.question),
    topic: meta.topic ?? '',
    grade: meta.grade ?? null,
    difficulty: meta.difficulty ?? null,
    options: entry.question.options.length,
    hasParams: !!entry.question.params,
    hash: hashOf(entry.body),
  };
}

export async function registerBankRoutes(app: FastifyInstance, deps: { prisma: PrismaClient }): Promise<void> {
  const { prisma } = deps;

  const full = async (userId: string, more: number) => {
    if ((await prisma.bankQuestion.count({ where: { userId } })) + more > MAX_BANK_QUESTIONS) {
      throw new AppError(422, 'bank_full', `The question bank holds at most ${MAX_BANK_QUESTIONS} questions`);
    }
  };

  app.get('/api/bank', async (req) => {
    const user = requireUser(req.user);
    const q = parse(
      z.object({
        q: z.string().trim().max(200).optional(),
        topic: z.string().trim().max(120).optional(),
        grade: z.coerce.number().int().min(1).max(11).optional(),
        difficulty: z.coerce.number().int().min(1).max(3).optional(),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
        limit: z.coerce.number().int().min(1).max(500).default(50),
      }),
      req.query,
    );
    const where: Prisma.BankQuestionWhereInput = {
      userId: user.id,
      ...(q.topic !== undefined ? { topic: q.topic } : {}),
      ...(q.grade ? { grade: q.grade } : {}),
      ...(q.difficulty ? { difficulty: q.difficulty } : {}),
      ...(q.q ? { OR: [{ text: { contains: q.q, mode: 'insensitive' } }, { topic: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [questions, total, topics] = await Promise.all([
      prisma.bankQuestion.findMany({ where, orderBy: [{ topic: 'asc' }, { createdAt: 'asc' }], skip: q.offset, take: q.limit }),
      prisma.bankQuestion.count({ where }),
      prisma.bankQuestion.groupBy({ by: ['topic'], where: { userId: user.id }, _count: { _all: true }, orderBy: { topic: 'asc' } }),
    ]);
    return {
      questions: questions.map(toBankDTO),
      total,
      topics: topics.map((t) => ({ topic: t.topic, count: t._count._all })),
    };
  });

  /** Ids of questions picked at random from a filter (a test of N questions per topic). */
  app.post('/api/bank/random', async (req) => {
    const user = requireUser(req.user);
    const body = parse(
      z.object({
        topic: z.string().trim().max(120).optional(),
        grade: z.number().int().min(1).max(11).optional(),
        difficulty: z.number().int().min(1).max(3).optional(),
        count: z.number().int().min(1).max(200),
      }),
      req.body,
    );
    const all = await prisma.bankQuestion.findMany({
      where: {
        userId: user.id,
        ...(body.topic !== undefined ? { topic: body.topic } : {}),
        ...(body.grade ? { grade: body.grade } : {}),
        ...(body.difficulty ? { difficulty: body.difficulty } : {}),
      },
    });
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [all[i], all[j]] = [all[j]!, all[i]!];
    }
    return { questions: all.slice(0, body.count).map(toBankDTO), available: all.length };
  });

  app.post('/api/bank', async (req, reply) => {
    const user = requireUser(req.user);
    const body = parse(z.object({ source: z.string().min(1).max(50_000), ...metaSchema }), req.body);
    const entry = single(body.source);
    await full(user.id, 1);
    const meta = { ...entry.meta, ...stripUndefined({ topic: body.topic, grade: body.grade, difficulty: body.difficulty }) };
    const values = data(entry, meta);
    if (await prisma.bankQuestion.findUnique({ where: { userId_hash: { userId: user.id, hash: values.hash } } })) {
      throw new AppError(409, 'bank_duplicate', 'This question is already in the bank');
    }
    const q = await prisma.bankQuestion.create({ data: { ...values, userId: user.id } });
    reply.code(201);
    return { question: toBankDTO(q) };
  });

  app.put('/api/bank/:qid', async (req) => {
    const user = requireUser(req.user);
    const { qid } = parse(z.object({ qid: z.string().min(1).max(64) }), req.params);
    const body = parse(z.object({ source: z.string().min(1).max(50_000), ...metaSchema }), req.body);
    const old = await prisma.bankQuestion.findFirst({ where: { id: qid, userId: user.id } });
    if (!old) throw new AppError(404, 'not_found', 'Question not found');
    const entry = single(body.source);
    const meta = { ...entry.meta, ...stripUndefined({ topic: body.topic, grade: body.grade, difficulty: body.difficulty }) };
    const values = data(entry, meta);
    const same = await prisma.bankQuestion.findUnique({ where: { userId_hash: { userId: user.id, hash: values.hash } } });
    if (same && same.id !== qid) throw new AppError(409, 'bank_duplicate', 'This question is already in the bank');
    const q = await prisma.bankQuestion.update({ where: { id: qid }, data: values });
    return { question: toBankDTO(q) };
  });

  app.delete('/api/bank/:qid', async (req, reply) => {
    const user = requireUser(req.user);
    const { qid } = parse(z.object({ qid: z.string().min(1).max(64) }), req.params);
    await prisma.bankQuestion.deleteMany({ where: { id: qid, userId: user.id } });
    reply.code(204);
  });

  /** All questions of a text (a project file): each keeps its own meta, else the given one. */
  app.post('/api/bank/import', async (req) => {
    const user = requireUser(req.user);
    const body = parse(z.object({ text: z.string().max(4_000_000), ...metaSchema }), req.body);
    const { entries, problems } = bankEntries(body.text);
    const defaults = stripUndefined({ topic: body.topic, grade: body.grade, difficulty: body.difficulty });
    const rows = entries.map((e) => data(e, { ...defaults, ...e.meta }));
    const known = new Set(
      (await prisma.bankQuestion.findMany({ where: { userId: user.id, hash: { in: rows.map((r) => r.hash) } }, select: { hash: true } })).map((r) => r.hash),
    );
    const fresh = rows.filter((r) => {
      if (known.has(r.hash)) return false;
      known.add(r.hash);
      return true;
    });
    await full(user.id, fresh.length);
    if (fresh.length) await prisma.bankQuestion.createMany({ data: fresh.map((r) => ({ ...r, userId: user.id })), skipDuplicates: true });
    return { added: fresh.length, skipped: rows.length - fresh.length, problems };
  });
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
