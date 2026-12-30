/**
 * Unified Structured AI Client for Theme Radar & RRG Intelligence
 *
 * Replaces duplicated inline NVIDIA NIM / Gemini clients across Theme Radar services.
 *  - Primary model: nvidia/nemotron-3.5-super-vl-120b-a12b (temperature 0.15, thinking disabled, no frequency_penalty)
 *  - Retries primary ONCE on timeout / 5xx / network error before falling back
 *  - Fallback model: gemini-helium
 *  - Uses strict json_schema when provided (logs warning on json_object fallback or finish_reason === 'length')
 *  - Runs recursive text sanitization on all returned JSON string fields before returning
 *
 * Zero dependencies on pdfkit / Prisma so it stays fast and cleanly testable.
 */

import { createGeminiClient, isGeminiConfigured } from './geminiClient.js';

export const PRIMARY_NIM_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const FALLBACK_GEMINI_MODEL = 'gemini-helium';
const NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1';

const DEFAULT_SKIP_SANITIZE_KEYS = new Set([
  'url',
  'call_url',
  'pdfUrl',
  'source_url',
  'rawUrl',
  'model_used',
  'modelUsed',
  'provider',
  'audit_mode',
  'schema_mode',
  'slot',
  'kind',
  'generated_at',
  'generatedAt',
  'id',
  'groupId',
  'phraseId',
  'clusterSignature',
  'symbol',
]);

export interface JsonSchemaSpec {
  name: string;
  schema: Record<string, any>;
}

export interface StructuredJsonRequest {
  systemInstruction: string;
  prompt: string;
  jsonSchema?: JsonSchemaSpec;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  label?: string;
}

export interface StructuredJsonResponse<T = any> {
  parsed: T;
  rawText: string;
  modelUsed: string;
  provider: 'nim' | 'gemini';
  schemaMode: 'json_schema' | 'json_object' | 'gemini';
  finishReason: string | null;
}

export function sanitizeStructuredString(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/[\u2248\u223C\u02DC\u2053\uFF5E]/g, '~')
    .replace(/\bdb_snapshot\b/gi, 'Financials Snapshot')
    .replace(/\bq1_promise_ledger\b/gi, 'prior concall')
    .replace(/\bq0_transcript\b/gi, 'latest concall transcript')
    .replace(/\bq0_ppt\b/gi, 'investor presentation')
    .replace(/\bNOT_AVAILABLE\b/gi, 'unavailable')
    .replace(/\bper\s+Q0\s+mode[^.;]*[.;]?/gi, '')
    .replace(/do\s+NOT\s+fabricate[^.]*\./gi, '')
    .replace(/\bVerdict:\s*[A-Z /]+(\([^)]*\))?\.?/gi, '')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function sanitizeStructuredValue<T>(
  val: T,
  skipKeys: Set<string> = DEFAULT_SKIP_SANITIZE_KEYS
): T {
  if (typeof val === 'string') return sanitizeStructuredString(val) as unknown as T;
  if (Array.isArray(val)) return val.map(item => sanitizeStructuredValue(item, skipKeys)) as unknown as T;
  if (val && typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      out[k] = skipKeys.has(k) ? v : sanitizeStructuredValue(v, skipKeys);
    }
    return out as T;
  }
  return val;
}

export function extractJsonObject(raw: string): any {
  const txt = String(raw || '').trim();
  if (!txt) throw new Error('Empty AI response');
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : txt;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('Malformed JSON response from AI model');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

function hasNimKey(): boolean {
  const k = (process.env.NVIDIA_NIM_API_KEY || '').trim();
  return Boolean(k && k !== 'dummy');
}

function isRetryableNimError(err: any): boolean {
  const status = Number(err?.status || err?.statusCode || 0);
  if (status >= 500 || status === 429 || status === 408) return true;
  const msg = String(err?.message || err || '');
  return /timeout|abort|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket|empty/i.test(msg);
}

function isSchemaRejectError(err: any): boolean {
  const status = Number(err?.status || err?.statusCode || 0);
  if (status !== 400 && status !== 422) return false;
  const msg = String(err?.message || err || '');
  return /json_schema|response_format|schema|strict|additionalProperties|unsupported/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runSingleNimStream(params: {
  client: any;
  model: string;
  systemInstruction: string;
  prompt: string;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  idleTimeoutMs: number;
  responseFormat: any;
  label: string;
}): Promise<{ rawText: string; finishReason: string | null }> {
  const controller = new AbortController();
  let timedOutReason = '';
  const overallTimer = setTimeout(() => {
    timedOutReason = `overall timeout after ${params.timeoutMs}ms`;
    controller.abort(new Error(timedOutReason));
  }, params.timeoutMs);

  let idleTimer: NodeJS.Timeout | null = null;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOutReason = `idle timeout after ${params.idleTimeoutMs}ms`;
      controller.abort(new Error(timedOutReason));
    }, params.idleTimeoutMs);
  };

  try {
    resetIdle();
    const payload: Record<string, any> = {
      model: params.model,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.prompt },
      ],
      temperature: params.temperature,
      max_tokens: params.maxTokens,
      stream: true,
      response_format: params.responseFormat,
      chat_template_kwargs: { enable_thinking: false },
    };

    const stream: any = await params.client.chat.completions.create(payload, {
      signal: controller.signal,
    });

    const parts: string[] = [];
    let finishReason: string | null = null;
    for await (const chunk of stream) {
      resetIdle();
      const choice = chunk?.choices?.[0];
      const delta = choice?.delta?.content;
      if (typeof delta === 'string' && delta) parts.push(delta);
      if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
        finishReason = choice.finish_reason;
      }
    }

    if (finishReason === 'length') {
      console.warn(
        `[aiStructuredClient:${params.label}] Output truncated (finish_reason=length, max_tokens=${params.maxTokens}) on ${params.model}.`
      );
    }

    const rawText = parts.join('').trim();
    if (!rawText) {
      throw new Error(timedOutReason || `Empty response from ${params.model}`);
    }
    return { rawText, finishReason };
  } finally {
    clearTimeout(overallTimer);
    if (idleTimer) clearTimeout(idleTimer);
  }
}

function extractGeminiText(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  for (const out of outputs) {
    if (typeof out?.text === 'string' && out.text.trim()) return out.text.trim();
    const parts = Array.isArray(out?.content) ? out.content : [];
    const joined = parts
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    if (joined) return joined;
  }
  return '';
}

export async function callStructuredJson<T = any>(
  req: StructuredJsonRequest
): Promise<StructuredJsonResponse<T>> {
  const nimAvailable = hasNimKey();
  const geminiAvailable = isGeminiConfigured();
  if (!nimAvailable && !geminiAvailable) {
    const err: any = new Error(
      'No AI provider key is configured. Add NVIDIA_NIM_API_KEY or GEMINI_API_KEY in Settings > Secrets.'
    );
    err.statusCode = 503;
    throw err;
  }

  const label = req.label || 'theme-radar';
  const maxTokens = req.maxTokens ?? 1800;
  const temperature = req.temperature ?? 0.15;
  const timeoutMs = req.timeoutMs ?? 60_000;
  const idleTimeoutMs = req.idleTimeoutMs ?? 30_000;

  let lastError: any = null;

  if (nimAvailable) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({
      apiKey: process.env.NVIDIA_NIM_API_KEY!.trim(),
      baseURL: NIM_BASE_URL,
      timeout: timeoutMs + 5_000,
      maxRetries: 0,
    });

    let activeFormat: any = req.jsonSchema
      ? {
          type: 'json_schema',
          json_schema: {
            name: req.jsonSchema.name,
            strict: true,
            schema: req.jsonSchema.schema,
          },
        }
      : { type: 'json_object' };
    let schemaMode: 'json_schema' | 'json_object' = req.jsonSchema ? 'json_schema' : 'json_object';

    // Exactly 2 attempts on PRIMARY_NIM_MODEL (initial + 1 retry on transient timeout/5xx/network error)
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await runSingleNimStream({
          client,
          model: PRIMARY_NIM_MODEL,
          systemInstruction: req.systemInstruction,
          prompt: req.prompt,
          maxTokens,
          temperature,
          timeoutMs,
          idleTimeoutMs,
          responseFormat: activeFormat,
          label,
        });
        const parsedRaw = extractJsonObject(res.rawText);
        const parsed = sanitizeStructuredValue<T>(parsedRaw);
        return {
          parsed,
          rawText: res.rawText,
          modelUsed: PRIMARY_NIM_MODEL,
          provider: 'nim',
          schemaMode,
          finishReason: res.finishReason,
        };
      } catch (err: any) {
        lastError = err;
        if (schemaMode === 'json_schema' && isSchemaRejectError(err)) {
          console.warn(
            `[aiStructuredClient:${label}] NIM rejected json_schema on ${PRIMARY_NIM_MODEL} (${err?.status || '400'}): ${err?.message || err}. Falling back to json_object.`
          );
          activeFormat = { type: 'json_object' };
          schemaMode = 'json_object';
          // Allow one clean retry with json_object even if on attempt 2
          try {
            const fallbackRes = await runSingleNimStream({
              client,
              model: PRIMARY_NIM_MODEL,
              systemInstruction: req.systemInstruction,
              prompt: req.prompt,
              maxTokens,
              temperature,
              timeoutMs,
              idleTimeoutMs,
              responseFormat: activeFormat,
              label,
            });
            const parsedRaw = extractJsonObject(fallbackRes.rawText);
            const parsed = sanitizeStructuredValue<T>(parsedRaw);
            return {
              parsed,
              rawText: fallbackRes.rawText,
              modelUsed: PRIMARY_NIM_MODEL,
              provider: 'nim',
              schemaMode: 'json_object',
              finishReason: fallbackRes.finishReason,
            };
          } catch (fbErr: any) {
            lastError = fbErr;
            break;
          }
        }
        if (attempt === 1 && isRetryableNimError(err)) {
          console.info(
            `[aiStructuredClient:${label}] Retrying ${PRIMARY_NIM_MODEL} once after error: ${err?.message || err}`
          );
          await sleep(800);
          continue;
        }
        console.warn(
          `[aiStructuredClient:${label}] ${PRIMARY_NIM_MODEL} failed (${err?.status || 'err'}): ${err?.message || err}. Falling back to ${FALLBACK_GEMINI_MODEL}.`
        );
        break;
      }
    }
  }

  if (!geminiAvailable) {
    const err: any = new Error(
      `AI provider temporarily unavailable (${lastError?.message || 'NIM failed and no Gemini key'}).`
    );
    err.statusCode = 503;
    throw err;
  }

  const ai = createGeminiClient();
  let timer: NodeJS.Timeout | undefined;
  try {
    const interaction: any = await Promise.race([
      (ai as any).interactions.create({
        model: FALLBACK_GEMINI_MODEL,
        input: req.prompt,
        system_instruction: req.systemInstruction,
        store: false,
        generation_config: { thinking_level: 'minimal' },
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Gemini (${FALLBACK_GEMINI_MODEL}) timeout after ${timeoutMs}ms`)),
          Math.min(timeoutMs, 45_000)
        );
      }),
    ]);
    const rawText = extractGeminiText(interaction);
    const parsedRaw = extractJsonObject(rawText);
    const parsed = sanitizeStructuredValue<T>(parsedRaw);
    return {
      parsed,
      rawText,
      modelUsed: FALLBACK_GEMINI_MODEL,
      provider: 'gemini',
      schemaMode: 'gemini',
      finishReason: null,
    };
  } catch (gemErr: any) {
    const err: any = new Error(
      `AI synthesis failed on both ${PRIMARY_NIM_MODEL} (${lastError?.message || 'skipped'}) and ${FALLBACK_GEMINI_MODEL} (${gemErr?.message || gemErr}).`
    );
    err.statusCode = 503;
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
