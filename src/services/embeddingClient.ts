/**
 * Batched Embedding Client with Zero-Blocker Local Fallback (Phase P1.1)
 *
 * Priority order:
 *   1. NVIDIA NIM dense embeddings (nvidia/nemotron-3.5-embed-8b -> nvidia/nemotron-3.5-embed-1b)
 *      with fast circuit-breaker on HTTP 400/404/DEGRADED/timeout.
 *   2. Google Gemini text embeddings (when GEMINI_API_KEY is configured).
 *   3. Deterministic local hashed TF + char-trigram Float32Array(256) fallback
 *      (embeddingModel = 'local-tfidf-trigram-v1') so Hybrid RRF vector cosine works
 *      immediately with zero external outage and cleanly upgrades when dense models recover.
 */

export const LOCAL_FALLBACK_EMBED_MODEL = 'local-tfidf-trigram-v1';
export const LOCAL_EMBED_DIM = 256;
export const DENSE_EMBED_DIM = 768;
const NIM_EMBED_MODELS = ['nvidia/nemotron-3.5-embed-8b', 'nvidia/nemotron-3.5-embed-1b'] as const;
const NIM_EMBED_URL = 'https://integrate.api.nvidia.com/v1/embeddings';
const CIRCUIT_COOLDOWN_MS = 10 * 60 * 1000;
const GEMINI_FREE_TIER_PACING_MS = 100;

export function getGeminiEmbeddingModelOrder(): string[] {
  const override = (process.env.GEMINI_EMBEDDING_MODEL || '').trim().replace(/^models\//i, '');
  const list = [override || 'gemini-embedding-2', 'gemini-embedding-2', 'gemini-embedding-001'];
  return Array.from(new Set(list.filter(Boolean)));
}

const modelCooldownUntil = new Map<string, number>();
const queryCache = new Map<string, { ts: number; vec: Float32Array; model: string }>();
const queryInFlight = new Map<string, Promise<{ vec: Float32Array; model: string }>>();
const QUERY_CACHE_TTL_MS = 30 * 60 * 1000;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'across', 'their',
  'limited', 'india', 'ltd', 'pvt', 'company', 'inc', 'corp', 'also', 'such', 'other',
  'used', 'uses', 'including', 'based', 'segments', 'products', 'services', 'business',
  'markets', 'market', 'major', 'leading', 'manufactures', 'manufacturing', 'provides',
  'supplies', 'provider', 'supplier', 'offers', 'operates', 'through', 'well', 'high',
]);

function fnv1aHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic L2-normalized signed feature-hashing vector combining:
 *  - Domain words & acronyms (high weight, handles HVDC, BESS, Kavach, CDMO, LFP)
 *  - Word bigrams (handles "data center", "power grid", "battery storage", "smart meter")
 *  - Character 3-grams / 4-grams (captures morphological similarity: transformer <-> transformers, solar <-> photovoltaic prefixes)
 */
export function computeLocalSemanticVector(text: string, dim: number = LOCAL_EMBED_DIM): Float32Array {
  const vec = new Float32Array(dim);
  const raw = String(text || '');
  if (!raw.trim()) return vec;

  const lower = raw.toLowerCase().replace(/[^a-z0-9&/+ -]/g, ' ');
  const tokens = lower
    .split(/\s+/)
    .map(t => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
    .filter(t => t.length >= 2 && !STOP_WORDS.has(t));

  const addFeature = (feat: string, wt: number) => {
    const h = fnv1aHash(feat);
    const idx = h % dim;
    const sign = ((h >>> 16) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * wt;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Stem naive English plurals lightly
    const stem = tok.length > 4 && tok.endsWith('s') && !tok.endsWith('ss') ? tok.slice(0, -1) : tok;
    addFeature(`w:${stem}`, tok.length <= 5 ? 2.2 : 1.7);

    if (i + 1 < tokens.length) {
      addFeature(`bg:${stem}_${tokens[i + 1]}`, 2.0);
    }
    if (stem.length >= 4) {
      const padded = `^${stem}$`;
      for (let p = 0; p + 3 <= padded.length; p++) {
        addFeature(`c3:${padded.slice(p, p + 3)}`, 0.45);
      }
      for (let p = 0; p + 4 <= padded.length; p++) {
        addFeature(`c4:${padded.slice(p, p + 4)}`, 0.55);
      }
    }
  }

  // L2 normalize
  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  if (normSq > 1e-12) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < dim; i++) vec[i] *= inv;
  }
  return vec;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na <= 1e-12 || nb <= 1e-12) return 0;
  return dot / Math.sqrt(na * nb);
}

export function serializeFloat32Buffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function deserializeFloat32Buffer(buf: Buffer | Uint8Array | null | undefined): Float32Array | null {
  if (!buf || buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null;
  const copy = new Uint8Array(buf.byteLength);
  copy.set(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  return new Float32Array(copy.buffer);
}

function l2Normalize(raw: number[]): Float32Array {
  const vec = new Float32Array(raw.length);
  let sum = 0;
  for (let i = 0; i < raw.length; i++) {
    const v = Number(raw[i]) || 0;
    vec[i] = v;
    sum += v * v;
  }
  if (sum > 1e-12) {
    const inv = 1 / Math.sqrt(sum);
    for (let i = 0; i < vec.length; i++) vec[i] *= inv;
  }
  return vec;
}

async function tryNimEmbeddings(
  texts: string[],
  inputType: 'query' | 'passage',
  timeoutMs = 8_000
): Promise<{ vecs: Float32Array[]; model: string } | null> {
  const key = (process.env.NVIDIA_NIM_API_KEY || '').trim();
  if (!key || key === 'dummy') return null;

  const now = Date.now();
  for (const model of NIM_EMBED_MODELS) {
    if ((modelCooldownUntil.get(model) || 0) > now) continue;
    try {
      const res = await fetch(NIM_EMBED_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          input: texts.map(t => t.slice(0, 2000)),
          input_type: inputType,
          encoding_format: 'float',
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        modelCooldownUntil.set(model, Date.now() + CIRCUIT_COOLDOWN_MS);
        console.info(`[embeddingClient] NIM ${model} HTTP ${res.status} — cooling down 10m.`);
        continue;
      }
      const json: any = await res.json();
      const data = Array.isArray(json?.data) ? json.data : [];
      if (data.length !== texts.length) {
        modelCooldownUntil.set(model, Date.now() + CIRCUIT_COOLDOWN_MS);
        continue;
      }
      data.sort((a: any, b: any) => Number(a?.index || 0) - Number(b?.index || 0));
      const vecs = data.map((d: any) => l2Normalize(Array.isArray(d?.embedding) ? d.embedding : []));
      if (vecs.every(v => v.length > 0)) {
        return { vecs, model };
      }
    } catch {
      modelCooldownUntil.set(model, Date.now() + CIRCUIT_COOLDOWN_MS);
    }
  }
  return null;
}

async function tryGeminiEmbedding(
  text: string,
  inputType: 'query' | 'passage' = 'query',
  timeoutMs = 8_000
): Promise<{ vec: Float32Array; model: string } | null> {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'dummy') return null;
  const models = getGeminiEmbeddingModelOrder();
  const prefix = inputType === 'query' ? 'task: search result | query: ' : 'title: none | text: ';
  const taskType = inputType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';

  for (const model of models) {
    if ((modelCooldownUntil.get(model) || 0) > Date.now()) continue;
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: { parts: [{ text: `${prefix}${text}`.slice(0, 2000) }] },
            taskType,
            outputDimensionality: DENSE_EMBED_DIM,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        }
      );
      if (!res.ok) {
        modelCooldownUntil.set(model, Date.now() + CIRCUIT_COOLDOWN_MS);
        console.info(`[embeddingClient] Gemini ${model} HTTP ${res.status} — cooling down 10m.`);
        continue;
      }
      const json: any = await res.json();
      const vals = json?.embedding?.values;
      if (Array.isArray(vals) && vals.length > 0) {
        return { vec: l2Normalize(vals), model: `gemini/${model}` };
      }
    } catch {
      modelCooldownUntil.set(model, Date.now() + CIRCUIT_COOLDOWN_MS);
    }
  }
  return null;
}

/**
 * Generates batched passage embeddings (1 text per Gemini embedContent call with RPM pacing)
 * with seamless fallback: NIM -> gemini-embedding-2 -> gemini-embedding-001 -> local-tfidf-trigram-v1.
 */
export async function embedPassages(
  texts: string[],
  opts?: { allowRemote?: boolean; pacingMs?: number; preferGemini?: boolean }
): Promise<{ vecs: Float32Array[]; model: string; isDense: boolean }> {
  if (!texts.length) return { vecs: [], model: LOCAL_FALLBACK_EMBED_MODEL, isDense: false };
  const allowRemote = opts?.allowRemote !== false;
  const pacingMs = Math.max(0, opts?.pacingMs ?? GEMINI_FREE_TIER_PACING_MS);

  if (allowRemote && !opts?.preferGemini && texts.length <= 32) {
    const nim = await tryNimEmbeddings(texts, 'passage');
    if (nim) return { vecs: nim.vecs, model: nim.model, isDense: true };
  }

  if (allowRemote && (process.env.GEMINI_API_KEY || '').trim() && texts.length <= 32) {
    const vecs: Float32Array[] = [];
    let usedModel = '';
    for (let i = 0; i < texts.length; i++) {
      if (i > 0 && pacingMs > 0) {
        await new Promise(resolve => setTimeout(resolve, pacingMs));
      }
      const g = await tryGeminiEmbedding(texts[i], 'passage');
      if (!g) {
        vecs.length = 0;
        break;
      }
      if (!usedModel) usedModel = g.model;
      vecs.push(g.vec);
    }
    if (vecs.length === texts.length && usedModel) {
      return { vecs, model: usedModel, isDense: true };
    }
  }

  return {
    vecs: texts.map(t => computeLocalSemanticVector(t)),
    model: LOCAL_FALLBACK_EMBED_MODEL,
    isDense: false,
  };
}

/**
 * Single-flight cached query embedding.
 */
export async function embedQuery(
  query: string,
  opts?: { preferModel?: string }
): Promise<{ vec: Float32Array; model: string }> {
  const normQ = String(query || '').trim().toLowerCase();
  if (!normQ) return { vec: new Float32Array(LOCAL_EMBED_DIM), model: LOCAL_FALLBACK_EMBED_MODEL };

  // If corpus vectors are local-fallback, match vector space directly with zero remote delay!
  if (opts?.preferModel === LOCAL_FALLBACK_EMBED_MODEL) {
    return { vec: computeLocalSemanticVector(normQ), model: LOCAL_FALLBACK_EMBED_MODEL };
  }

  const cached = queryCache.get(normQ);
  if (cached && Date.now() - cached.ts < QUERY_CACHE_TTL_MS) {
    return { vec: cached.vec, model: cached.model };
  }
  const existing = queryInFlight.get(normQ);
  if (existing) return existing;

  const task = (async () => {
    const gem = await tryGeminiEmbedding(normQ, 'query');
    if (gem) {
      queryCache.set(normQ, { ts: Date.now(), ...gem });
      return gem;
    }
    const nim = await tryNimEmbeddings([normQ], 'query');
    if (nim?.vecs?.[0]) {
      const out = { vec: nim.vecs[0], model: nim.model };
      queryCache.set(normQ, { ts: Date.now(), ...out });
      return out;
    }
    const out = { vec: computeLocalSemanticVector(normQ), model: LOCAL_FALLBACK_EMBED_MODEL };
    queryCache.set(normQ, { ts: Date.now(), ...out });
    return out;
  })();

  queryInFlight.set(normQ, task);
  try {
    return await task;
  } finally {
    queryInFlight.delete(normQ);
  }
}
