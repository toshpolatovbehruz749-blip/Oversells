import { AppError } from '../errors.js';
import { aiUnavailable, type AiAttachment, type AiClient, type AiCompletion, type AiCompletionRequest } from './ai-client.js';

export interface GeminiAiClientOptions {
  apiKey: string;
  /** e.g. gemini-3.8-flash */
  model: string;
  /** Asked when the model is busy (503) or its free limit is used up (429); limits are per model. */
  fallbackModel?: string;
  timeoutMs: number;
  /** https://generativelanguage.googleapis.com by default; a local mock in tests. */
  baseURL?: string;
}

/** Why Gemini stops a candidate that is not an answer we can use. */
const BLOCKED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT']);

interface GeminiPart {
  text?: string;
  thought?: boolean;
}
interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

const part = (a: AiAttachment) => ({ inlineData: { mimeType: a.mediaType, data: a.data } });

/**
 * Google Gemini through its REST API (generateContent), as a second AI provider beside Claude
 * (AI_PROVIDER=gemini). The answer is constrained to the request's JSON schema
 * (responseMimeType + responseJsonSchema), so the AI features work the same with either.
 * Pictures and PDFs go inline. A busy model (429/503) is tried once more after a short wait,
 * then the fallback model (on the free tier each model has its own limits).
 */
export class GeminiAiClient implements AiClient {
  constructor(private readonly opts: GeminiAiClientOptions) {}

  async complete(req: AiCompletionRequest): Promise<AiCompletion> {
    const models = [this.opts.model, ...(this.opts.fallbackModel && this.opts.fallbackModel !== this.opts.model ? [this.opts.fallbackModel] : [])];
    let res: Response | null = null;
    for (const model of models) {
      res = await this.post(model, req);
      if (res.status !== 429 && res.status !== 503) break;
    }
    return this.read(res!);
  }

  /** One model, tried once more after two seconds when it is busy. */
  private async post(model: string, req: AiCompletionRequest): Promise<Response> {
    const base = (this.opts.baseURL ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [...(req.attachments ?? []).map(part), { text: req.prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: req.schema,
        maxOutputTokens: req.maxTokens ?? 8000,
      },
    });
    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': this.opts.apiKey },
          body,
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
      } catch {
        throw aiUnavailable();
      }
      if ((res.status === 429 || res.status === 503) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      break;
    }
    if (!res) throw aiUnavailable();
    return res;
  }

  private async read(res: Response): Promise<AiCompletion> {
    if (res.status === 429 || res.status === 503) throw new AppError(503, 'ai_busy', 'The AI service is busy or its daily free limit is used up, try again later');
    if (!res.ok) throw aiUnavailable();
    const answer = (await res.json().catch(() => null)) as GeminiResponse | null;
    if (!answer) throw aiUnavailable('The AI answer could not be read');
    if (answer.promptFeedback?.blockReason) throw new AppError(422, 'ai_refused', 'The AI declined this request');
    const candidate = answer.candidates?.[0];
    if (!candidate) throw aiUnavailable();
    if (candidate.finishReason && BLOCKED.has(candidate.finishReason)) throw new AppError(422, 'ai_refused', 'The AI declined this request');
    if (candidate.finishReason === 'MAX_TOKENS') throw aiUnavailable('The AI answer was too long');
    const text = (candidate.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw aiUnavailable('The AI answer could not be read');
    }
    const usage = answer.usageMetadata ?? {};
    return {
      data,
      inputTokens: usage.promptTokenCount ?? 0,
      outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
    };
  }
}
