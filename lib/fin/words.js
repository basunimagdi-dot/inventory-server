// Claude's wording of the week's decisions (optional). The decision, its title and every number in it are ours: Claude gets the
// fixed sentence with a code in the place of the name, and writes it better with a first step to take. It is off until the owner
// turns it on, a sentence is asked for once and kept, and anything doubtful in the answer leaves the fixed sentence as it was.
import { createHash } from 'node:crypto';
import { pool } from '../db.js';
import { askJson, sampleEnabled, whyNot } from '../sample.js';
import { OpError } from '../ops.js';
import { mark, marks, OPS } from './store.js';
import { X, fill } from './decide.js';

const REST = 10 * 60e3; let running = null, until = 0, why = '';
const idOf = (m) => createHash('sha256').update(JSON.stringify([m.kind, m.title, m.text])).digest('hex').slice(0, 24);
const isOn = async (c) => !!(await marks(c, 'ai'))[0]?.data.on, keptOf = async (c) => new Map((await marks(c, 'said')).map((m) => [m.data.k, m.data.text]));
// a decision that was answered keeps the sentence of that day; it is worded only while that is still today's sentence
const ours = (x, m) => m && x.text === fill(m.text, m);

// the codes of one question: the same name is the same code
function codes(list) {
  const seen = new Map(), n = {};
  return list.map((m) => { if (!m.name) return ''; const k = m.kind + '|' + m.name; if (!seen.has(k)) seen.set(k, `[${m.kind} ${(n[m.kind] = (n[m.kind] || 0) + 1)}]`); return seen.get(k); });
}
const send = (list) => { const cs = codes(list); return list.map((m, i) => ({ n: i + 1, title: m.title.replaceAll(X, cs[i]), text: m.text.replaceAll(X, cs[i]) })); };

const SYSTEM = `بتكتب لصاحب مصنع في مصر قرارات الأسبوع بتاعته. كل قرار جايلك بعنوانه وبالجملة اللي البرنامج كتبها من أرقامه.
اكتب لكل قرار نص جديد بالعامية المصرية البسيطة، من جملتين لتلاتة: إيه اللي حصل، وبعدين أول خطوة عملية يعملها. اللي هيقرا مش محاسب ولا مبرمج.
- الأرقام: استخدم أرقام القرار نفسه بس وانقلها زي ما هي بالظبط (زي 12,500 و18%). ماتحسبش رقم جديد، وماتقربش، وماتكتبش رقم بالكلام مش مكتوب في القرار.
- الأسماء متبدلة بأكواد زي [عميل 1]. اكتب الكود زي ما هو بالقوسين، ومن غير ما تخمن هو مين.
- ماتقولش سبب مش مكتوب في القرار. لو السبب مش معروف، الخطوة هي إنه يتأكد منه.
- ماتتهمش حد، وماتقولش على عميل إنه متأخر. نسبة المكسب اسمها «المكسب على التكلفة» بس.
- كلام عادي من غير عناوين ولا نجوم ولا كلمات إنجليزي.`;
const SCHEMA = { type: 'object', additionalProperties: false, required: ['texts'], properties: { texts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'text'], properties: { n: { type: 'integer' }, text: { type: 'string' } } } } } };

// ---------- the answer is checked, not trusted ----------
const flat = (t) => t.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/٬/g, ',').replace(/(\d)،(?=\d)/g, '$1,').replace(/٪/g, '%').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const numbers = (t) => (flat(t).match(/\d+(?:[.,]\d+)*\s?%?/g) || []).map((x) => x.replace(/[,\s]/g, ''));
const SAID = 'نص نصف ربع تلت ثلث تلتين ثلثين ضعف ضعفين اضعاف مليون مليونين ملايين الف الفين الاف ميه مئه ميتين تلتميه ربعميه خمسميه اتنين اثنين تلاته ثلاثه تلات اربعه اربع خمسه خمس سته ست سبعه سبع تمانيه ثمانيه تمن تسعه تسع عشره عشر عشرين تلاتين ثلاثين اربعين خمسين ستين سبعين تمانين ثمانين تسعين مرتين يومين اسبوعين شهرين سنتين يناير فبراير مارس ابريل مايو يونيو يوليو اغسطس سبتمبر اكتوبر نوفمبر ديسمبر'.split(' ');
const spoken = (t) => { const w = new Set(flat(t).split(/[^\p{L}]+/u)); return SAID.filter((s) => ['', 'ال', 'و', 'وال', 'ب', 'بال', 'ل', 'لل', 'ف', 'فال', 'ك'].some((p) => w.has(p + s))); };
const BAD = /متاخر|هامش|ربحيه|نسبه (ال)?(ربح|مكسب)|عيب|معيوب|سرق|اختلاس|نصاب|تلاعب|احتيال/;
// the sentence with X back in the place of the code, or '' when it can't be used
export function check(m, code, t) {
  if (typeof t !== 'string') return ''; let s = t.trim().replace(/\s+/g, ' '); if (code) s = s.replaceAll(code, X);
  const bare = s.replaceAll(X, ' '), own = m.title + ' ' + m.text, ok = new Set(numbers(own.replaceAll(X, ' '))), said = new Set(spoken(own));
  if (s.length < 20 || s.length > 450 || (!code && s.includes(X)) || /[[\]{}<>*#_`|\\]|[A-Za-z]|https?:/.test(bare)) return '';
  if (numbers(bare).some((n) => !ok.has(n)) || spoken(bare).some((w) => !said.has(w)) || BAD.test(flat(bare))) return '';
  if (/(^|[^\p{L}])(ال|لل|ل|و|ب)?(عميل|مندوب|صنف|حساب) \d/u.test(flat(bare))) return ''; // a code without its brackets
  if (/%/.test(flat(bare)) && /مكسب/.test(flat(bare)) && !/علي التكلفه|علي تكلفته/.test(flat(bare))) return '';
  return s;
}

// What the screen shows: «said» beside the fixed sentence, and what is still to be asked for (the newest week only).
export async function dress(c, d, newest) {
  const on = await isOn(c), ready = sampleEnabled(), kept = await keptOf(c), sent = send(d.list.filter((x) => ours(x, x.mask)).map((x) => x.mask)); let due = 0;
  const list = d.list.map(({ mask: m, ...x }) => { if (!on || !ours(x, m)) return x; const t = kept.get(idOf(m)); if (t === undefined) due++; return t ? { ...x, said: fill(t, m) } : x; });
  const wait = Date.now() < until; return { ...d, list, words: { ready, on, due: on && ready && newest && !wait ? due : 0, why: on && wait && due ? why : '', sent } };
}
async function ask(user, list) {
  const cs = codes(list); let out;
  try { out = await askJson(SYSTEM, JSON.stringify(send(list)), SCHEMA); } catch (e) { why = whyNot(e); until = Date.now() + REST; console.error('Wording of the decisions:', e?.status || e?.code || e?.name); return; }
  for (const [i, m] of list.entries()) { const t = check(m, cs[i], (Array.isArray(out?.texts) ? out.texts : []).find((y) => y?.n === i + 1)?.text); await mark(pool, user, 'said', idOf(m), { text: t }); }
}
// One question at a time, for the sentences of this week that were never asked about.
export async function tell(user, v) {
  if (running) return running; if (!v.decisions?.words.due) return;
  const kept = await keptOf(pool), list = v.decisions.list.map((x) => [x, v.measures.get(x.id)?.mask]).filter(([x, m]) => ours(x, m) && !kept.has(idOf(m))).map(([, m]) => m);
  if (running) return running; if (!list.length) return;
  running = ask(user, list).finally(() => { running = null; }); return running;
}
OPS.ai = async ({ c, user }, { on }) => {
  if (typeof on !== 'boolean') throw new OpError(400, 'invalid_argument', 'طلب غير صالح.');
  if (on && !sampleEnabled()) throw new OpError(409, 'unavailable', 'لازم مفتاح API على السيرفر الأول.');
  until = 0; await mark(c, user, 'ai', 'all', on ? { on } : null); return { label: on ? 'تشغيل صياغة Claude لقرارات الأسبوع' : 'قفل صياغة Claude لقرارات الأسبوع' };
};
