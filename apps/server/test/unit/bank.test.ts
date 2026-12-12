import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../helpers/context.js';
import { FakeRunner } from '../helpers/fake-runner.js';

const r = String.raw;
const q = (text: string, meta = '') => [r`\begin{savol}` + meta, `  ${text}`, r`  \togri{$1$}`, r`  \variant{$2$}`, r`\end{savol}`].join('\n');

describe('question bank', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext(new FakeRunner());
  });
  afterEach(() => ctx.close());

  it('adds, lists, filters, edits and deletes the user\'s own questions', async () => {
    const add = await ctx.api.inject({ method: 'POST', url: '/api/bank', payload: { source: q('Birinchi savol', '[mavzu=Kasrlar, sinf=5]'), difficulty: 2 } });
    expect(add.statusCode).toBe(201);
    const first = add.json().question;
    expect(first).toMatchObject({ topic: 'Kasrlar', grade: 5, difficulty: 2, options: 2, hasParams: false });
    expect(first.source).toBe(q('Birinchi savol', '[mavzu={Kasrlar}, sinf=5, qiyinlik=2]'));

    // The same question again is refused; a question with numbers is marked.
    expect((await ctx.api.inject({ method: 'POST', url: '/api/bank', payload: { source: q('Birinchi   savol', '[mavzu=Boshqa]') } })).statusCode).toBe(409);
    const withParams = r`\begin{savol}
  \parametrlar{a = 2..9}
  $\son{a}+1$?
  \togri{$\son{a+1}$}
  \variant{$\son{a+2}$}
\end{savol}`;
    const second = (await ctx.api.inject({ method: 'POST', url: '/api/bank', payload: { source: withParams, topic: 'Qoʻshish' } })).json().question;
    expect(second.hasParams).toBe(true);

    // Broken questions say why.
    const broken = await ctx.api.inject({ method: 'POST', url: '/api/bank', payload: { source: r`\begin{savol} x \variant{1}\variant{2}\end{savol}` } });
    expect(broken.statusCode).toBe(422);
    expect(broken.json().error.code).toBe('bank_no_correct');

    let list = (await ctx.api.inject('/api/bank')).json();
    expect(list.total).toBe(2);
    expect(list.topics).toEqual([
      { topic: 'Kasrlar', count: 1 },
      { topic: 'Qoʻshish', count: 1 },
    ]);
    expect((await ctx.api.inject('/api/bank?topic=Kasrlar')).json().questions.map((x: { id: string }) => x.id)).toEqual([first.id]);
    expect((await ctx.api.inject('/api/bank?q=birinchi')).json().total).toBe(1);
    expect((await ctx.api.inject('/api/bank?grade=7')).json().total).toBe(0);

    const edited = await ctx.api.inject({ method: 'PUT', url: `/api/bank/${first.id}`, payload: { source: q('Tahrirlangan savol'), topic: 'Kasrlar', grade: 6 } });
    expect(edited.json().question).toMatchObject({ grade: 6, text: 'Tahrirlangan savol\n✓ $1$\n○ $2$' });

    // Someone else sees none of it and cannot change it.
    const other = ctx.client();
    await other.register('boshqa@test.uz');
    expect((await other.inject('/api/bank')).json().total).toBe(0);
    expect((await other.inject({ method: 'PUT', url: `/api/bank/${first.id}`, payload: { source: q('X') } })).statusCode).toBe(404);
    await other.inject({ method: 'DELETE', url: `/api/bank/${first.id}` });

    expect((await ctx.api.inject({ method: 'DELETE', url: `/api/bank/${first.id}` })).statusCode).toBe(204);
    list = (await ctx.api.inject('/api/bank')).json();
    expect(list.total).toBe(1);
    expect((await ctx.client().inject('/api/bank')).statusCode).toBe(401);
  });

  it('imports a whole file, skipping questions it already has, and picks at random', async () => {
    const text = [q('Bir', '[mavzu=A, qiyinlik=1]'), q('Ikki'), q('Uch'), r`\begin{savol} buzuq \variant{1} \end{savol}`].join('\n\n');
    const res = (await ctx.api.inject({ method: 'POST', url: '/api/bank/import', payload: { text, topic: 'B', grade: 7 } })).json();
    expect(res).toMatchObject({ added: 3, skipped: 0 });
    expect(res.problems).toHaveLength(1);
    expect((await ctx.api.inject({ method: 'POST', url: '/api/bank/import', payload: { text } })).json()).toMatchObject({ added: 0, skipped: 3 });

    const topics = (await ctx.api.inject('/api/bank')).json().topics;
    expect(topics).toEqual([
      { topic: 'A', count: 1 },
      { topic: 'B', count: 2 },
    ]);
    const picked = (await ctx.api.inject({ method: 'POST', url: '/api/bank/random', payload: { topic: 'B', count: 5 } })).json();
    expect(picked.available).toBe(2);
    expect(picked.questions.map((x: { topic: string; grade: number }) => [x.topic, x.grade])).toEqual([
      ['B', 7],
      ['B', 7],
    ]);
  });
});
