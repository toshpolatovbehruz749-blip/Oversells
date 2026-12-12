import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FallbackAiClient, type AiClient } from '../../src/ai/ai-client.js';
import { GeminiAiClient } from '../../src/ai/gemini-client.js';
import { AppError } from '../../src/errors.js';
import { createTestContext, type TestContext } from '../helpers/context.js';
import { FakeRunner } from '../helpers/fake-runner.js';

interface Captured {
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, any>;
}

/** A local stand-in for the Gemini API (generateContent) that records requests. */
async function mockGemini(respond: (n: number) => { status: number; json: unknown }) {
  const captured: Captured[] = [];
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      captured.push({ url: req.url ?? '', headers: req.headers, body: JSON.parse(raw) });
      const r = respond(captured.length);
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, captured, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const answer = (text: string, finishReason = 'STOP') => ({
  candidates: [{ content: { role: 'model', parts: [{ text: 'oʻylayapman…', thought: true }, { text }] }, finishReason }],
  usageMetadata: { promptTokenCount: 21, candidatesTokenCount: 8, thoughtsTokenCount: 5 },
});
const schema = { type: 'object', properties: { explanation: { type: 'string' } }, required: ['explanation'] };

describe('GeminiAiClient', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('asks generateContent for JSON in the schema, with the key in a header and pictures inline', async () => {
    const api = await mockGemini(() => ({ status: 200, json: answer('{"explanation":"Qavs yetishmaydi"}') }));
    close = api.close;
    const client = new GeminiAiClient({ apiKey: 'AIza-test', model: 'gemini-3.8-flash', timeoutMs: 5000, baseURL: api.url });
    const out = await client.complete({
      system: 'SYS',
      prompt: 'PROMPT',
      schema,
      attachments: [{ mediaType: 'image/png', data: 'aGVsbG8=' }],
    });
    // Thought parts are not the answer; thinking counts as output.
    expect(out).toEqual({ data: { explanation: 'Qavs yetishmaydi' }, inputTokens: 21, outputTokens: 13 });
    const req = api.captured[0]!;
    expect(req.url).toBe('/v1beta/models/gemini-3.8-flash:generateContent');
    expect(req.headers['x-goog-api-key']).toBe('AIza-test');
    expect(req.url).not.toContain('AIza');
    expect(req.body).toEqual({
      systemInstruction: { parts: [{ text: 'SYS' }] },
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }, { text: 'PROMPT' }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 8000 },
    });
  });

  it('maps blocked, cut-off, unreadable and busy answers to app errors', async () => {
    const cases: Array<[unknown, number, string]> = [
      [answer('{}', 'SAFETY'), 422, 'ai_refused'],
      [{ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }, 422, 'ai_refused'],
      [answer('{"explanation":"yarim', 'MAX_TOKENS'), 502, 'ai_unavailable'],
      [answer('bu JSON emas'), 502, 'ai_unavailable'],
    ];
    for (const [json, status, code] of cases) {
      const api = await mockGemini(() => ({ status: 200, json }));
      const client = new GeminiAiClient({ apiKey: 'k', model: 'm', timeoutMs: 5000, baseURL: api.url });
      await expect(client.complete({ system: 's', prompt: 'p', schema })).rejects.toMatchObject({ statusCode: status, code });
      await api.close();
    }
    // The free daily limit used up: tried once more, then «busy».
    const busy = await mockGemini(() => ({ status: 429, json: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } }));
    const client = new GeminiAiClient({ apiKey: 'k', model: 'm', timeoutMs: 5000, baseURL: busy.url });
    await expect(client.complete({ system: 's', prompt: 'p', schema })).rejects.toMatchObject({ statusCode: 503, code: 'ai_busy' });
    expect(busy.captured).toHaveLength(2);
    await busy.close();
    // A 503 that passes on the second try is an answer.
    const flaky = await mockGemini((n) => (n === 1 ? { status: 503, json: {} } : { status: 200, json: answer('{"explanation":"ok"}') }));
    close = flaky.close;
    const again = new GeminiAiClient({ apiKey: 'k', model: 'm', timeoutMs: 5000, baseURL: flaky.url });
    expect((await again.complete({ system: 's', prompt: 'p', schema })).data).toEqual({ explanation: 'ok' });
  }, 20_000);
});

describe('GeminiAiClient fallback model', () => {
  it('asks the fallback model when the main one stays busy, and not otherwise', async () => {
    const api = await mockGemini((n) => (n <= 2 ? { status: 503, json: {} } : { status: 200, json: answer('{"explanation":"zaxira"}') }));
    const client = new GeminiAiClient({ apiKey: 'k', model: 'gemini-3.8-flash', fallbackModel: 'gemini-3.5-flash-lite', timeoutMs: 5000, baseURL: api.url });
    expect((await client.complete({ system: 's', prompt: 'p', schema })).data).toEqual({ explanation: 'zaxira' });
    expect(api.captured.map((c) => c.url)).toEqual([
      '/v1beta/models/gemini-3.8-flash:generateContent',
      '/v1beta/models/gemini-3.8-flash:generateContent',
      '/v1beta/models/gemini-3.5-flash-lite:generateContent',
    ]);
    await api.close();
    // A refusal is an answer: no second model for it.
    const refused = await mockGemini(() => ({ status: 200, json: answer('{}', 'SAFETY') }));
    const c2 = new GeminiAiClient({ apiKey: 'k', model: 'a', fallbackModel: 'b', timeoutMs: 5000, baseURL: refused.url });
    await expect(c2.complete({ system: 's', prompt: 'p', schema })).rejects.toMatchObject({ code: 'ai_refused' });
    expect(refused.captured).toHaveLength(1);
    await refused.close();
  }, 20_000);
});

describe('AI_PROVIDER=gemini', () => {
  let ctx: TestContext | undefined;
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await ctx?.close();
    await close?.();
    ctx = undefined;
  });

  it('turns the AI features on with a Gemini key, and stays off without one', async () => {
    ctx = await createTestContext(new FakeRunner(), { AI_ENABLED: 'true', AI_PROVIDER: 'gemini' });
    expect((await ctx.api.inject('/api/ai/status')).json().status.enabled).toBe(false);
    await ctx.close();
    const api = await mockGemini(() => ({ status: 200, json: answer('{}') }));
    close = api.close;
    ctx = await createTestContext(new FakeRunner(), { AI_ENABLED: 'true', AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_BASE_URL: api.url });
    expect((await ctx.api.inject('/api/ai/status')).json().status.enabled).toBe(true);
  });
});

describe('FallbackAiClient', () => {
  const req = { system: 'S', prompt: 'P', schema };
  const ok = (name: string): AiClient => ({ complete: async () => ({ data: { from: name }, inputTokens: 1, outputTokens: 1 }) });
  const failing = (code: string, status = 503): AiClient => ({
    complete: async () => {
      throw new AppError(status, code, code);
    },
  });

  it('asks the backup (Claude) only when the main provider is busy or not answering', async () => {
    const seen: unknown[] = [];
    expect((await new FallbackAiClient(ok('gemini'), ok('claude')).complete(req)).data).toEqual({ from: 'gemini' });
    expect((await new FallbackAiClient(failing('ai_busy'), ok('claude'), (e) => seen.push(e)).complete(req)).data).toEqual({ from: 'claude' });
    expect((await new FallbackAiClient(failing('ai_unavailable', 502), ok('claude')).complete(req)).data).toEqual({ from: 'claude' });
    expect(seen).toHaveLength(1);
    // A refusal is an answer, not an outage: the backup is not asked.
    await expect(new FallbackAiClient(failing('ai_refused', 422), ok('claude')).complete(req)).rejects.toMatchObject({ code: 'ai_refused' });
  });

  it('turns the AI features on with only a Claude key when Gemini is chosen', async () => {
    const ctx = await createTestContext(new FakeRunner(), { AI_ENABLED: 'true', AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: 'sk-test' });
    expect((await ctx.api.inject('/api/ai/status')).json().status.enabled).toBe(true);
    await ctx.close();
  });
});
