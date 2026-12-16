// ---------- Robust model calls: retry with backoff + salvage of rejected output ----------
import { z } from 'zod';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const MAX_WAIT_MS = 150_000;   // longest we will wait out a rate limit (was 90s; a 119s wait was refused before)
const NUDGE = '\n\nYour previous reply was not valid JSON. The input is given above in this message. Reply with ONLY the JSON object, no other text.';
// "52.275s", "1m26.4s", "250ms", plain seconds like "30", or an HTTP-date -> milliseconds
function parseDuration(value?: string): number | null {
  if (!value) return null;
  const t = String(value).trim();

  // Plain number of seconds, e.g. "30" or "2.5"
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(parseFloat(t) * 1000);

  // HTTP-date such as "Wed, 21 Oct 2026 07:28:00 GMT": wait until that moment.
  // The day-name check keeps Date.parse away from strings like "52.275s".
  if (/^[A-Za-z]{3,9},/.test(t)) {
    const when = Date.parse(t);
    if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  }

  // Unit form, e.g. "1m26.4s", "7.66s", "250ms"
  const unit: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  let total = 0;
  let found = false;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    total += parseFloat(m[1]) * unit[m[2]];
    found = true;
  }
  return found ? Math.round(total) : null;
}

// Walk err -> err.cause -> err.error until we find the API error (it has statusCode/responseBody)
function findApiError(err: any): any {
  let cur = err;
  for (let i = 0; i < 5 && cur; i++) {
    if (cur.statusCode !== undefined || cur.responseBody !== undefined) return cur;
    cur = cur.cause ?? cur.error;
  }
  return null;
}

// Groq puts the error code, message and the model's rejected output inside responseBody
function readBody(api: any): { code?: string; message?: string; failed?: string } {
  let e: any = null;
  try { e = JSON.parse(api.responseBody)?.error; } catch {}
  e = e ?? api.data?.error ?? {};
  return {
    code: e.code,
    message: typeof e.message === 'string' ? e.message : undefined,
    failed: typeof e.failed_generation === 'string' ? e.failed_generation : undefined,
  };
}

function rateLimitWait(api: any): number {
  const h = api?.responseHeaders ?? {};
  const ms = parseDuration(h['retry-after']) ?? parseDuration(h['x-ratelimit-reset-tokens']) ?? 20_000;
  return ms + 1000;   // small safety margin
}

const looksLikeNetwork = (e: any) =>
  /fetch failed|network|timeout|timed out|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up/i
    .test(`${e?.message ?? ''} ${e?.cause?.code ?? ''} ${e?.code ?? ''}`);

const backoff = (attempt: number) =>
  Math.min(20_000, 2_000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 1000);   // 2s, 4s, 8s (+ jitter)

const fmtWait = (ms: number) => (ms >= 90_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 1000)}s`);

// Parse JSON, tolerating text or code fences around it
function parseLoose(text: string): any | null {
  const t = text.trim();
  const tries = [t];
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a !== -1 && b > a) tries.push(t.slice(a, b + 1));
  for (const s of tries) {
    try { return JSON.parse(s); } catch {}
  }
  return null;
}

// Mastra throws when the model stops at the length limit, even if the JSON it produced is complete
function findTruncated(err: any): string | null {
  for (let e = err, depth = 0; e && depth < 5; e = e.cause ?? e.error, depth++) {
    if (e.id === 'STRUCTURED_OUTPUT_TRUNCATED' || e.details?.finishReason === 'length') {
      return typeof e.details?.value === 'string' ? e.details.value : '';
    }
  }
  return null;
}

// Clean up arrays of objects:
//  1. an entry that is an object written as a string ("{ \"subject\": ... }") is parsed back into an object
//  2. any other entry that is not an object (stray "", ":", null, numbers) is dropped
function dropJunk(v: any, stats: { dropped: number; recovered: number }): any {
  const isObj = (x: any) => x && typeof x === 'object' && !Array.isArray(x);
  if (Array.isArray(v)) {
    const fixed = v.map((x: any) => {
      if (typeof x === 'string' && /^\s*\{[\s\S]*\}\s*$/.test(x)) {
        try {
          const o = JSON.parse(x);
          if (isObj(o)) { stats.recovered++; return o; }
        } catch {}
      }
      return x;
    });
    const hasObj = fixed.some(isObj);
    const items = hasObj ? fixed.filter((x: any) => isObj(x) || (stats.dropped++, false)) : fixed;
    return items.map((x: any) => dropJunk(x, stats));
  }
  if (isObj(v)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dropJunk(x, stats)]));
  }
  return v;
}

// Try to turn the model's rejected output into a valid, schema-checked object.
// `fill` gives defaults for keys the model left out (for example { notSpecific: [] }); keys the model wrote win.
function salvage(raw: string, schema: z.ZodTypeAny, label: string, fill: Record<string, any> = {}): any | null {
  const parsed = parseLoose(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.log(`[${label}] could not parse the rejected output as a JSON object`);
    return null;
  }
  const stats = { dropped: 0, recovered: 0 };
  const check = schema.safeParse(dropJunk({ ...fill, ...parsed }, stats));
  if (!check.success) {
    console.log(`[${label}] rejected output still fails the schema:`, JSON.stringify(check.error.issues.slice(0, 3)));
    return null;
  }
  console.log(`[${label}] SALVAGED (recovered ${stats.recovered} string-encoded entries, dropped ${stats.dropped} stray ones)`);
  return check.data;
}

export type RunOptions = {
  maxAttempts?: number;                 // default 3
  fill?: Record<string, any>;           // defaults for keys the model may leave out, e.g. { notSpecific: [] }
  maxWaitMs?: number;                   // longest rate-limit wait we accept, default MAX_WAIT_MS
  generateOptions?: Record<string, any> // extra options passed to agent.generate (for example provider options)
};

// `opts` may also be a plain number (max attempts), so old calls like run(a, p, s, 'X', 3) still work
export async function run(
  agent: any,
  prompt: string,
  schema: z.ZodType,
  label: string,
  opts: RunOptions | number = {},
): Promise<any> {
  const o: RunOptions = typeof opts === 'number' ? { maxAttempts: opts } : opts;
  const maxAttempts = o.maxAttempts ?? 3;
  const maxWait = o.maxWaitMs ?? MAX_WAIT_MS;
  const fill = o.fill ?? {};

  let lastErr: any;
  let quota: { retryAfterMs: number; daily: boolean } | null = null;
  let currentPrompt = prompt;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res: any = await agent.generate(currentPrompt, { structuredOutput: { schema }, ...(o.generateOptions ?? {}) });

      // Normal case, or the answer came back as plain text instead of an object
      const obj = res.object ?? (res.text ? salvage(res.text, schema, label, fill) : null);
      if (obj) {
        console.log(`\n[${label}]`, JSON.stringify(obj, null, 2));
        return obj;
      }
      const empty: any = new Error(
        `no structured output (finishReason=${res.finishReason}, text=${String(res.text).slice(0, 200)})`,
      );
      empty.retryable = true;
      throw empty;
    } catch (err: any) {
      lastErr = err;
      const api = findApiError(err);
      const status: number | undefined = api?.statusCode;
      const body: { code?: string; message?: string; failed?: string } = api ? readBody(api) : {};

            // 0. The model hit the length limit: the text it produced may still be a complete, valid answer
      const cut = findTruncated(err);
      if (cut !== null) {
        const saved = cut ? salvage(cut, schema, label, fill) : null;
        if (saved) {
          console.log(`\n[${label}]`, JSON.stringify(saved, null, 2));
          return saved;
        }
        err.retryable = true;   // otherwise let the next attempt try again
      }

      // 1. The model answered but Groq rejected the format: try to rescue that answer
      if (body.failed) {
        const saved = salvage(body.failed, schema, label, fill);
        if (saved) {
          console.log(`\n[${label}]`, JSON.stringify(saved, null, 2));
          return saved;
        }
      }

      // 2. Decide whether another attempt can help
      const badFormat = status === 400 && (body.code === 'json_validate_failed' || body.code === 'tool_use_failed');
      const retryable =
        err?.retryable === true ||
        (!api && looksLikeNetwork(err)) ||
        status === 429 || status === 408 || status === 409 ||
        (status !== undefined && status >= 500) ||
        badFormat;
      if (!retryable || attempt === maxAttempts) break;   // 401, wrong model name, config errors: fail fast
      if (badFormat || err?.retryable === true) currentPrompt = prompt + NUDGE;   // <-- new
      
      let waitMs = backoff(attempt);
      if (status === 429) {
        waitMs = rateLimitWait(api);
        if (waitMs > maxWait) {
          const daily = /tokens per day|\(TPD\)/i.test(body.message ?? '');
          quota = { retryAfterMs: waitMs, daily };
          console.log(
            `[${label}] ${daily ? 'daily token limit' : 'rate limit'} resets in ${fmtWait(waitMs)}, too long to wait.`,
          );
          break;
        }
      }
      const why = status ? `${status} ${body.code ?? ''}`.trim() : String(err?.message ?? err).slice(0, 120);
      console.log(`[${label}] attempt ${attempt}/${maxAttempts} failed (${why}). Retrying in ${(waitMs / 1000).toFixed(1)}s...`);
      await sleep(waitMs);
    }
  }

  const failure: any = new Error(`${label} failed: ${String(lastErr?.message ?? lastErr).slice(0, 300)}`);
  failure.cause = lastErr;
  failure.quota = quota;   // null normally; { retryAfterMs, daily } when we gave up on a rate limit
  throw failure;
}