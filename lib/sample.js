// Reading handwritten stocktake photos with Claude (optional: needs ANTHROPIC_API_KEY).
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
