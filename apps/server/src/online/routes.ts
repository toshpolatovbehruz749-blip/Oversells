import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { OnlineAttempt, OnlineTest, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import {
  MAX_ONLINE_ATTEMPTS,
  MAX_ONLINE_TESTS,
  parseBank,
  plainQuestion,
  studentVariant,
  type OnlineAttemptDTO,
  type OnlineAttemptStart,
  type OnlineResult,
  type OnlineResultsDTO,
  type OnlineTestDTO,
  type TestQuestion,
} from '@oversells/shared';
import { requireUser } from '../auth/http.js';
import { AppError } from '../errors.js';
import { parse } from '../validation.js';

/**
 * Online tests. The teacher makes one from bank questions and shares /t/<token>; a student
 * types a name and gets an own variant (numbers and order from a random seed). The right
 * answers never leave the server before the student hands in.
 */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** A minute of slack for slow phones and networks after the time limit. */
const GRACE_MS = 60_000;

const notFound = () => new AppError(404, 'not_found', 'Test not found');

function toTestDTO(t: OnlineTest, stats?: { attempts: number; average: number | null }): OnlineTestDTO {
  return {
    id: t.id,
    title: t.title,
    token: t.token,
    questions: t.count,
    shuffleQuestions: t.shuffleQuestions,
    shuffleOptions: t.shuffleOptions,
    timeLimitMin: t.timeLimitMin,
    showAnswers: t.showAnswers,
    open: t.open,
    attempts: stats?.attempts ?? 0,
    average: stats?.average ?? null,
    createdAt: t.createdAt.toISOString(),
  };
}

const toAttemptDTO = (a: OnlineAttempt): OnlineAttemptDTO => ({
  id: a.id,
  name: a.name,
  score: a.score,
  total: a.total,
  startedAt: a.startedAt.toISOString(),
  finishedAt: a.finishedAt?.toISOString() ?? null,
  late: a.late,
});

function variantOf(test: OnlineTest, seed: number) {
  return studentVariant(test.questions as unknown as TestQuestion[], seed, {
    shuffleQuestions: test.shuffleQuestions,
    shuffleOptions: test.shuffleOptions,
  });
}

function resultOf(test: OnlineTest, a: OnlineAttempt): OnlineResult | null {
  if (a.score === null) return null;
  const key = a.key as number[];
  const chosen = (a.answers as Array<number | null> | null) ?? [];
  return {
    score: a.score,
    total: a.total,
    late: a.late,
    answers: test.showAnswers ? key.map((right, i) => ({ right, chosen: chosen[i] ?? null })) : null,
  };
}

const sameSecret = (secret: string, hash: string) => {
  const a = Buffer.from(sha(secret), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};

export async function registerOnlineTestRoutes(app: FastifyInstance, deps: { prisma: PrismaClient }): Promise<void> {
  const { prisma } = deps;
  const idParams = z.object({ id: z.string().min(1).max(64) });

  const ownTest = async (userId: string, id: string) => {
    const t = await prisma.onlineTest.findFirst({ where: { id, userId } });
    if (!t) throw notFound();
    return t;
  };

  // --- the teacher ---------------------------------------------------------------------

  app.post('/api/online-tests', async (req, reply) => {
    const user = requireUser(req.user);
    const body = parse(
      z.object({
        title: z.string().trim().min(1).max(200),
        source: z.string().min(1).max(2_000_000),
        shuffleQuestions: z.boolean().default(true),
        shuffleOptions: z.boolean().default(true),
        timeLimitMin: z.number().int().min(1).max(600).nullable().default(null),
        showAnswers: z.boolean().default(true),
      }),
      req.body,
    );
    const { questions, problems } = parseBank(body.source);
    if (questions.length === 0) throw new AppError(422, 'no_questions', 'There are no usable \\begin{savol} questions');
    if (questions.length > 300) throw new AppError(422, 'too_many_questions', 'An online test holds at most 300 questions');
    if ((await prisma.onlineTest.count({ where: { userId: user.id } })) >= MAX_ONLINE_TESTS) {
      throw new AppError(422, 'too_many_tests', `At most ${MAX_ONLINE_TESTS} online tests; delete old ones`);
    }
    const test = await prisma.onlineTest.create({
      data: {
        userId: user.id,
        title: body.title,
        token: randomBytes(12).toString('base64url'),
        questions: questions as unknown as object,
        count: questions.length,
        shuffleQuestions: body.shuffleQuestions,
        shuffleOptions: body.shuffleOptions,
        timeLimitMin: body.timeLimitMin,
        showAnswers: body.showAnswers,
      },
    });
    reply.code(201);
    return { test: toTestDTO(test), problems };
  });

  app.get('/api/online-tests', async (req) => {
    const user = requireUser(req.user);
    const tests = await prisma.onlineTest.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
    const stats = await prisma.onlineAttempt.groupBy({
      by: ['testId'],
      where: { testId: { in: tests.map((t) => t.id) } },
      _count: { _all: true },
    });
    const finished = await prisma.onlineAttempt.findMany({
      where: { testId: { in: tests.map((t) => t.id) }, score: { not: null } },
      select: { testId: true, score: true, total: true },
    });
    return {
      tests: tests.map((t) => {
        const done = finished.filter((f) => f.testId === t.id);
        return toTestDTO(t, {
          attempts: stats.find((s) => s.testId === t.id)?._count._all ?? 0,
          average: done.length ? done.reduce((sum, f) => sum + f.score! / f.total, 0) / done.length : null,
        });
      }),
    };
  });

  app.get('/api/online-tests/:id', async (req): Promise<OnlineResultsDTO> => {
    const user = requireUser(req.user);
    const { id } = parse(idParams, req.params);
    const test = await ownTest(user.id, id);
    const attempts = await prisma.onlineAttempt.findMany({ where: { testId: id }, orderBy: { startedAt: 'asc' } });
    const bank = test.questions as unknown as TestQuestion[];
    const questions = bank.map((q) => ({ text: plainQuestion({ ...q, options: [] }).slice(0, 200), right: 0, answered: 0 }));
    for (const a of attempts) {
      if (a.score === null) continue;
      const key = a.key as number[];
      const order = a.order as number[];
      const answers = (a.answers as Array<number | null>) ?? [];
      order.forEach((b, i) => {
        const q = questions[b];
        if (!q) return;
        q.answered++;
        if (answers[i] === key[i]) q.right++;
      });
    }
    const done = attempts.filter((a) => a.score !== null);
    return {
      test: toTestDTO(test, {
        attempts: attempts.length,
        average: done.length ? done.reduce((s, a) => s + a.score! / a.total, 0) / done.length : null,
      }),
      attempts: attempts.map(toAttemptDTO),
      questions,
    };
  });

  app.patch('/api/online-tests/:id', async (req) => {
    const user = requireUser(req.user);
    const { id } = parse(idParams, req.params);
    const body = parse(z.object({ open: z.boolean().optional(), showAnswers: z.boolean().optional() }), req.body);
    await ownTest(user.id, id);
    return { test: toTestDTO(await prisma.onlineTest.update({ where: { id }, data: body })) };
  });

  app.delete('/api/online-tests/:id', async (req, reply) => {
    const user = requireUser(req.user);
    const { id } = parse(idParams, req.params);
    await prisma.onlineTest.deleteMany({ where: { id, userId: user.id } });
    reply.code(204);
  });

  app.delete('/api/online-tests/:id/attempts/:attempt', async (req, reply) => {
    const user = requireUser(req.user);
    const { id, attempt } = parse(z.object({ id: z.string().max(64), attempt: z.string().max(64) }), req.params);
    await ownTest(user.id, id);
    await prisma.onlineAttempt.deleteMany({ where: { id: attempt, testId: id } });
    reply.code(204);
  });

  // --- the student (no account) ----------------------------------------------------------

  const tokenParams = z.object({ token: z.string().min(8).max(40) });
  const limited = (max: number) => ({ config: { rateLimit: { max, timeWindow: 60_000 } } });

  const testByToken = async (token: string) => {
    const t = await prisma.onlineTest.findUnique({ where: { token } });
    if (!t) throw notFound();
    return t;
  };

  app.get('/api/public/online/:token', limited(120), async (req) => {
    const { token } = parse(tokenParams, req.params);
    const t = await testByToken(token);
    return { title: t.title, questions: t.count, timeLimitMin: t.timeLimitMin, open: t.open };
  });

  app.post('/api/public/online/:token/start', limited(30), async (req, reply): Promise<OnlineAttemptStart> => {
    const { token } = parse(tokenParams, req.params);
    const { name } = parse(z.object({ name: z.string().trim().min(2).max(80) }), req.body);
    const test = await testByToken(token);
    if (!test.open) throw new AppError(403, 'test_closed', 'The teacher has closed this test');
    if ((await prisma.onlineAttempt.count({ where: { testId: test.id } })) >= MAX_ONLINE_ATTEMPTS) {
      throw new AppError(403, 'test_full', 'This test has no more places');
    }
    const seed = randomInt(1, 2 ** 31 - 1);
    const variant = variantOf(test, seed);
    const secret = randomBytes(24).toString('base64url');
    const attempt = await prisma.onlineAttempt.create({
      data: {
        testId: test.id,
        name: name.normalize('NFC'),
        seed,
        secretHash: sha(secret),
        key: variant.key,
        order: variant.order,
        total: variant.key.length,
      },
    });
    reply.code(201);
    return {
      attemptId: attempt.id,
      secret,
      title: test.title,
      name: attempt.name,
      questions: variant.questions,
      timeLimitMin: test.timeLimitMin,
      startedAt: attempt.startedAt.toISOString(),
      result: null,
    };
  });

  const attemptParams = z.object({ attempt: z.string().min(1).max(64) });
  const ownAttempt = async (attemptId: string, secret: string) => {
    const a = await prisma.onlineAttempt.findUnique({ where: { id: attemptId }, include: { test: true } });
    if (!a || !sameSecret(secret, a.secretHash)) throw notFound();
    return a;
  };

  /** Back to an attempt after a reload: the same variant, or its result. */
  app.post('/api/public/online/attempts/:attempt/resume', limited(60), async (req): Promise<OnlineAttemptStart> => {
    const { attempt } = parse(attemptParams, req.params);
    const { secret } = parse(z.object({ secret: z.string().min(10).max(100) }), req.body);
    const a = await ownAttempt(attempt, secret);
    return {
      attemptId: a.id,
      secret,
      title: a.test.title,
      name: a.name,
      questions: variantOf(a.test, a.seed).questions,
      timeLimitMin: a.test.timeLimitMin,
      startedAt: a.startedAt.toISOString(),
      result: resultOf(a.test, a),
    };
  });

  app.post('/api/public/online/attempts/:attempt/submit', limited(30), async (req): Promise<OnlineResult> => {
    const { attempt } = parse(attemptParams, req.params);
    const body = parse(
      z.object({ secret: z.string().min(10).max(100), answers: z.array(z.number().int().min(0).max(5).nullable()).max(300) }),
      req.body,
    );
    const a = await ownAttempt(attempt, body.secret);
    if (a.score !== null) return resultOf(a.test, a)!;
    const key = a.key as number[];
    const answers = key.map((_, i) => body.answers[i] ?? null);
    const score = key.filter((right, i) => answers[i] === right).length;
    const late = a.test.timeLimitMin !== null && Date.now() > a.startedAt.getTime() + a.test.timeLimitMin * 60_000 + GRACE_MS;
    // Only the first hand-in counts (two tabs, a double tap).
    const { count } = await prisma.onlineAttempt.updateMany({
      where: { id: a.id, score: null },
      data: { answers, score, late, finishedAt: new Date() },
    });
    const saved = count ? { ...a, answers, score, late } : await prisma.onlineAttempt.findUniqueOrThrow({ where: { id: a.id } });
    return resultOf(a.test, saved)!;
  });
}
