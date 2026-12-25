// Everything that is asked of Claude (optional: needs ANTHROPIC_API_KEY): reading handwritten stocktake photos, and wording
// the week's decisions (lib/fin/words.js).
import Anthropic from '@anthropic-ai/sdk';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
export const IMAGE_LIMITS = { maxCount: 8, maxInputBytes: 20 * 1024 * 1024 };
let client = null;

export function sampleEnabled() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

function getClient() {
  if (!client) client = new Anthropic({ timeout: 10 * 60e3, maxRetries: 2 });
  return client;
}

function firstJson(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try { return JSON.parse(text.slice(s, e + 1)); } catch { return null; }
}

// images: [{ media_type, data(base64) }]
export async function readImages(prompt, images, signal) {
  const content = [
    ...images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } })),
    { type: 'text', text: prompt },
  ];
  const stream = getClient().beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    output_config: { effort: 'high' },
    // If the model declines, the API retries on its default fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{ role: 'user', content }],
  }, { signal });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') {
    const err = new Error('refused');
    err.code = 'refused';
    throw err;
  }
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  const json = firstJson(text);
  if (!json) {
    const err = new Error('no_json');
    err.code = 'no_json';
    throw err;
  }
  return json;
}

// One short question, answered as JSON of the given shape.
export async function askJson(system, text, schema) {
  const msg = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: text }],
  }, { timeout: 60e3, maxRetries: 1 });
  const last = msg.stop_reason === 'end_turn' && msg.content.filter((b) => b.type === 'text').at(-1);
  if (!last) throw Object.assign(new Error('refused'), { code: 'refused' });
  return JSON.parse(last.text);
}
// Why a question got no answer, in words for the owner.
export function whyNot(e) {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return 'مفتاح الـAPI اللي على السيرفر مش مقبول.';
  if (e instanceof Anthropic.RateLimitError || e?.status >= 500) return 'Claude مشغول دلوقتي.';
  if (e instanceof Anthropic.APIConnectionError) return 'السيرفر ماوصلش لـClaude.';
  if (e instanceof Anthropic.APIError) return 'الطلب اترفض. راجع رصيد حساب الـAPI.';
  return 'رد Claude ماكانش صالح.';
}
