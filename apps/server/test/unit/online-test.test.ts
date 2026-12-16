import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../helpers/context.js';
import { FakeRunner } from '../helpers/fake-runner.js';

const r = String.raw;
const SOURCE = r`
\begin{savol}
  \parametrlar{a = 2..9, b = 11..19}
  $\son{a} \cdot \son{b}$ = ?
  \togri{$\son{a*b}$}
  \variant{$\son{a*b+1}$}
  \variant{$\son{a*b-1}$}
\end{savol}
\begin{savol}
  Uchburchak burchaklari yigʻindisi?
  \togri{$180^\circ$}
  \variant{$90^\circ$}
\end{savol}`;

/** The right option of a shown question (the test knows its own questions). */
function rightOf(q: { text: string; options: string[] }): number {
  const m = /\$(\d) \\cdot (\d+)\$/.exec(q.text);
  return q.options.indexOf(m ? `$${Number(m[1]) * Number(m[2])}$` : '$180^\\circ$');
}

describe('online tests', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext(new FakeRunner());
  });
  afterEach(() => ctx.close());

  it('lets students solve their own variants and shows the teacher the results', async () => {
    const made = await ctx.api.inject({ method: 'POST', url: '/api/online-tests', payload: { title: '5-sinf nazorat', source: SOURCE, timeLimitMin: 20 } });
    expect(made.statusCode).toBe(201);
    const test = made.json().test;
    expect(test).toMatchObject({ questions: 2, open: true, attempts: 0 });

    // A student without an account.
    const student = ctx.client();
    expect((await student.inject(`/api/public/online/${test.token}`)).json()).toEqual({ title: '5-sinf nazorat', questions: 2, timeLimitMin: 20, open: true });
    const start = (await student.inject({ method: 'POST', url: `/api/public/online/${test.token}/start`, payload: { name: 'Ali Valiyev' } })).json();
    expect(start.questions).toHaveLength(2);
    expect(JSON.stringify(start)).not.toMatch(/correct|key|seed/);

    // Coming back gives the same questions; a wrong secret gives nothing.
    const again = (await student.inject({ method: 'POST', url: `/api/public/online/attempts/${start.attemptId}/resume`, payload: { secret: start.secret } })).json();
    expect(again.questions).toEqual(start.questions);
    expect((await student.inject({ method: 'POST', url: `/api/public/online/attempts/${start.attemptId}/resume`, payload: { secret: 'x'.repeat(20) } })).statusCode).toBe(404);

    // One right, one wrong.
    // Right on the multiplication, wrong on the triangle.
    const answers = start.questions.map((q: { text: string; options: string[] }) => (/cdot/.test(q.text) ? rightOf(q) : (rightOf(q) + 1) % q.options.length));
    const result = (await student.inject({ method: 'POST', url: `/api/public/online/attempts/${start.attemptId}/submit`, payload: { secret: start.secret, answers } })).json();
    expect(result).toMatchObject({ score: 1, total: 2, late: false });
    expect(result.answers.map((a: { right: number; chosen: number }) => a.right === a.chosen)).toEqual(start.questions.map((q: { text: string }) => /cdot/.test(q.text)));
    // A second hand-in does not change the score.
    const twice = (await student.inject({ method: 'POST', url: `/api/public/online/attempts/${start.attemptId}/submit`, payload: { secret: start.secret, answers: [0, 0] } })).json();
    expect(twice.score).toBe(1);

    // Another student, all right.
    const s2 = (await ctx.client().inject({ method: 'POST', url: `/api/public/online/${test.token}/start`, payload: { name: 'Lola' } })).json();
    await ctx.client().inject({ method: 'POST', url: `/api/public/online/attempts/${s2.attemptId}/submit`, payload: { secret: s2.secret, answers: s2.questions.map(rightOf) } });

    const res = (await ctx.api.inject(`/api/online-tests/${test.id}`)).json();
    expect(res.attempts.map((a: { name: string; score: number }) => [a.name, a.score])).toEqual([
      ['Ali Valiyev', 1],
      ['Lola', 2],
    ]);
    expect(res.test.average).toBeCloseTo(0.75);
    expect(res.questions.map((q: { right: number; answered: number }) => [q.right, q.answered])).toEqual([
      [2, 2],
      [1, 2],
    ]);

    // Closed: no new students. Other teachers see nothing.
    await ctx.api.inject({ method: 'PATCH', url: `/api/online-tests/${test.id}`, payload: { open: false } });
    expect((await ctx.client().inject({ method: 'POST', url: `/api/public/online/${test.token}/start`, payload: { name: 'Kech' } })).statusCode).toBe(403);
    const other = ctx.client();
    await other.register('boshqa@test.uz');
    expect((await other.inject(`/api/online-tests/${test.id}`)).statusCode).toBe(404);
    expect((await other.inject('/api/online-tests')).json().tests).toEqual([]);
    expect((await ctx.api.inject('/api/online-tests')).json().tests[0]).toMatchObject({ attempts: 2, open: false });
  });

  it('refuses a source without questions and a too short name', async () => {
    expect((await ctx.api.inject({ method: 'POST', url: '/api/online-tests', payload: { title: 'T', source: 'matn' } })).statusCode).toBe(422);
    const test = (await ctx.api.inject({ method: 'POST', url: '/api/online-tests', payload: { title: 'T', source: SOURCE } })).json().test;
    expect((await ctx.client().inject({ method: 'POST', url: `/api/public/online/${test.token}/start`, payload: { name: 'A' } })).statusCode).toBe(400);
    expect((await ctx.client().inject({ method: 'POST', url: '/api/online-tests', payload: { title: 'T', source: SOURCE } })).statusCode).toBe(401);
  });
});
