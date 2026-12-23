/**
 * List prices in USD per million tokens.
 *
 * Anthropic rows follow Anthropic's published API pricing (cache writes are
 * billed at 1.25x the input price for the 5-minute cache and 2x for the 1-hour
 * cache; cache reads have their own per-model price). Rows for other providers are rough
 * reference points; check your provider's pricing page and edit this table if
 * you need exact numbers. Prices change; a pull request that updates a row is
 * welcome.
 */
export const MODEL_PRICING = {
  'claude-fable-5-2': { label: 'Claude Fable 5.2', inputPer1M: 8, outputPer1M: 40, cacheReadPer1M: 0.2 },
  'claude-fable-5-1': { label: 'Claude Fable 5.1', inputPer1M: 10, outputPer1M: 50, cacheReadPer1M: 0.25 },
  'claude-fable-5': { label: 'Claude Fable 5', inputPer1M: 10, outputPer1M: 50, cacheReadPer1M: 1 },
  'claude-opus-5-6': { label: 'Claude Opus 5.6', inputPer1M: 4, outputPer1M: 20, cacheReadPer1M: 0.2 },
  'claude-opus-5-5': { label: 'Claude Opus 5.5', inputPer1M: 4, outputPer1M: 20, cacheReadPer1M: 0.2 },
  'claude-opus-5': { label: 'Claude Opus 5', inputPer1M: 5, outputPer1M: 25, cacheReadPer1M: 0.5 },
  'claude-opus-4-6': { label: 'Claude Opus 4.5 - 4.8', inputPer1M: 5, outputPer1M: 25, cacheReadPer1M: 0.5 },
  'claude-opus-4-1': { label: 'Claude Opus 4 / 4.1', inputPer1M: 15, outputPer1M: 75, cacheReadPer1M: 1.5 },
  'claude-sonnet-5-6': { label: 'Claude Sonnet 5.6', inputPer1M: 2, outputPer1M: 10, cacheReadPer1M: 0.1 },
  'claude-sonnet-5-5': { label: 'Claude Sonnet 5.5', inputPer1M: 2, outputPer1M: 10, cacheReadPer1M: 0.1 },
  'claude-sonnet-5': { label: 'Claude Sonnet 5', inputPer1M: 2, outputPer1M: 10, cacheReadPer1M: 0.2 },
  'claude-sonnet-4-6': { label: 'Claude Sonnet 4 - 4.6', inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.3 },
  'claude-haiku-5-5': { label: 'Claude Haiku 5.5', inputPer1M: 0.1, outputPer1M: 0.5, cacheReadPer1M: 0.01 },
  'claude-haiku-4-5': { label: 'Claude Haiku 4.5', inputPer1M: 1, outputPer1M: 5, cacheReadPer1M: 0.1 },
  'gpt-5.2-codex': { label: 'GPT-5.x / Codex (approx.)', inputPer1M: 2.5, outputPer1M: 10, cacheReadPer1M: 0.25 },
  'gemini-3-pro': { label: 'Gemini 3 Pro (approx.)', inputPer1M: 1.25, outputPer1M: 5, cacheReadPer1M: 0.125 },
  'deepseek-v4': { label: 'DeepSeek V4 (approx.)', inputPer1M: 0.27, outputPer1M: 1.1, cacheReadPer1M: 0.027 },
};

export const DEFAULT_PRICING_KEY = 'claude-sonnet-4-6';
export const CACHE_WRITE_MULTIPLIER = 1.25; // 5-minute cache lifetime
export const CACHE_WRITE_1H_MULTIPLIER = 2; //  1-hour cache lifetime

const RULES = [
  [/fable-?5[-.]2|mythos-?5[-.]2/, 'claude-fable-5-2'],
  [/fable-?5[-.]1|mythos-?5[-.]1/, 'claude-fable-5-1'],
  [/fable|mythos/, 'claude-fable-5'],
  [/opus-?5[-.]6/, 'claude-opus-5-6'],
  [/opus-?5[-.]5/, 'claude-opus-5-5'],
  [/opus-?5/, 'claude-opus-5'],
  [/opus-?4[-.][5-9]/, 'claude-opus-4-6'],
  [/opus-?4|3-opus|opus-?3/, 'claude-opus-4-1'],
  [/opus/, 'claude-opus-5-6'],
  [/sonnet-?5[-.]6/, 'claude-sonnet-5-6'],
  [/sonnet-?5[-.]5/, 'claude-sonnet-5-5'],
  [/sonnet-?5/, 'claude-sonnet-5'],
  [/sonnet/, 'claude-sonnet-4-6'],
  [/haiku-?5[-.]5/, 'claude-haiku-5-5'],
  [/haiku/, 'claude-haiku-4-5'],
  [/claude/, DEFAULT_PRICING_KEY],
  [/gpt|codex|\bo[134]\b|\bo[134]-/, 'gpt-5.2-codex'],
  [/gemini/, 'gemini-3-pro'],
  [/deepseek/, 'deepseek-v4'],
];

/** Maps a model id as logged (e.g. `claude-opus-5-5[1m]`) to a pricing row key. */
export function resolvePricingKey(model) {
  const m = String(model || '').toLowerCase();
  if (MODEL_PRICING[m]) return m;
  for (const [re, key] of RULES) if (re.test(m)) return key;
  return DEFAULT_PRICING_KEY;
}

export function pricingFor(keyOrModel) {
  return MODEL_PRICING[keyOrModel] || MODEL_PRICING[resolvePricingKey(keyOrModel)];
}

/**
 * USD cost of token counts { input, cacheWrite, cacheWrite1h, cacheRead, output }
 * at a pricing row. cacheWrite1h is the part of cacheWrite that used the 1-hour cache.
 */
export function costOf(t, p) {
  const w1h = Math.min(t.cacheWrite1h || 0, t.cacheWrite || 0);
  return (
    ((t.input || 0) * p.inputPer1M +
      ((t.cacheWrite || 0) - w1h) * p.inputPer1M * CACHE_WRITE_MULTIPLIER +
      w1h * p.inputPer1M * CACHE_WRITE_1H_MULTIPLIER +
      (t.cacheRead || 0) * p.cacheReadPer1M +
      (t.output || 0) * p.outputPer1M) /
    1e6
  );
}
