// 型で練習: the pattern list, today's three, the example player, and a pattern round started from a (mocked) generation.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers';
  const d = fs.readdirSync(base).find((x) => x.startsWith('chromium-'));
  return `${base}/${d}/chrome-linux/chrome`;
}
const [OUT, TOKEN] = [process.argv[2], process.argv[3]];
const H = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
const errors = [];
ctx.on('page', (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/500|501|404|401/.test(m.text())) errors.push(m.text()); }); });
await ctx.addInitScript((token) => {
  try { localStorage.setItem('synapse.token', token); } catch {}
  window.__spoken = [];
  class FakeRec extends EventTarget { constructor() { super(); window.__rec = this; } start() { this.__on = true; setTimeout(() => this.onstart && this.onstart(new Event('s')), 0); } stop() { this.__on = false; this.onend && this.onend(new Event('e')); } abort() { this.stop(); } }
  window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
  window.__emit = (text, isFinal) => { const r = window.__rec; if (!r || !r.onresult || !r.__on) return false; r.onresult({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text, confidence: 0.9 }, length: 1 }] }); if (isFinal && r.onspeechend) r.onspeechend(new Event('y')); return true; };
  const fakeSynth = { getVoices: () => [], speak: (u) => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend({}), 30); }, cancel() {}, speaking: false, onvoiceschanged: null, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
}, TOKEN);
// Generation is mocked, but we check what the page sends and store real items through the real API so counts/rounds use the DB.
let lastReq = null;
await ctx.route('**/api/instant/generate', async (r) => {
  lastReq = JSON.parse(r.request().postData());
  if (Array.isArray(lastReq.patterns) && lastReq.patterns.length >= 2) {
    const ids = lastReq.patterns.map((x) => x.id).sort().join('+');
    const frames = lastReq.patterns.map((x) => x.frame).join(' + ');
    const items = [
      { level: lastReq.level, cueKind: 'sentence', cue: '体調が悪くなってきた気がするけど、頑張ります。', answer: "I feel like I'm getting sick, but I'll do my best.", alternatives: [], keywords: [], hint: `型: ${frames}`, topic: `combo:${ids}`, source: 'ai' },
      { level: lastReq.level, cueKind: 'situation', cue: '遅くなりそうな気がするが、行くつもりだと同僚に言う。', answer: "I feel like I'm gonna be late, but I'm still coming.", alternatives: [], keywords: ['I feel like', 'but'], hint: `型: ${frames}`, topic: `combo:${ids}`, source: 'ai' },
    ];
    const res = await fetch('http://127.0.0.1:8787/api/instant/items', { method: 'POST', headers: H, body: JSON.stringify({ items }) });
    return r.fulfill({ status: 200, body: await res.text(), headers: { 'Content-Type': 'application/json' } });
  }
  const p = lastReq.pattern;
  const items = [
    { level: p.level ?? 1, cueKind: 'sentence', cue: 'そんなにお腹は空いていません。', answer: "I'm not that hungry.", alternatives: [], keywords: [], hint: `型: ${p.frame}`, topic: `pattern:${p.id}`, source: 'ai' },
    { level: p.level ?? 1, cueKind: 'situation', cue: '同僚にスポーツは特に好きではないと伝える。', answer: "I'm not that into sports.", alternatives: ["I'm not really into sports."], keywords: ["I'm not that"], hint: `型: ${p.frame}`, topic: `pattern:${p.id}`, source: 'ai' },
    { level: p.level ?? 1, cueKind: 'transform', cue: "I'm not really tired.", transform: `${p.frame} で`, answer: "I'm not that tired.", alternatives: [], keywords: [], hint: `型: ${p.frame}`, topic: `pattern:${p.id}`, source: 'ai' },
  ];
  const res = await fetch('http://127.0.0.1:8787/api/instant/items', { method: 'POST', headers: H, body: JSON.stringify({ items }) });
  await r.fulfill({ status: 200, body: await res.text(), headers: { 'Content-Type': 'application/json' } });
});
// A clean slate for the two topics this suite drives: items left by an earlier run would skip the generate step.
{
  const all = await (await fetch('http://127.0.0.1:8787/api/instant/items', { headers: H })).json();
  for (const it of all.filter((i) => i.topic === 'pattern:a1' || i.topic === 'combo:b10+b8')) await fetch(`http://127.0.0.1:8787/api/instant/items/${it.id}`, { method: 'DELETE', headers: H });
}
await fetch('http://127.0.0.1:8787/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ sttEngine: 'browser', ttsEngine: 'browser', uiLang: 'ja' }) });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:5173/instant');
await page.waitForSelector('text=型で練習');
const rows = await page.locator('li[data-pattern]').count();
console.log('55 patterns listed:', rows === 55, `(${rows})`, '| today\'s three:', (await page.locator('text=今日の 3 つ').count()) === 1);
await page.fill('input[aria-label="型を探す（英語・日本語・例文）"]', 'wanna');
await sleep(200);
console.log('search narrows the list:', (await page.locator('li[data-pattern]').count()) <= 3);
await page.fill('input[aria-label="型を探す（英語・日本語・例文）"]', '');
await sleep(200);
const a1 = page.locator('li[data-pattern="a1"]');
await a1.locator('button[aria-expanded]').click();
await sleep(200);
console.log('examples shown:', (await a1.locator('ul li').count()) === 5, '| paraphrase frames shown:', /同じ意味の別の型/.test(await a1.textContent()));
await a1.locator('ul li button').first().click();
await sleep(200);
console.log('example plays:', (await page.evaluate(() => window.__spoken)).some((s) => /not that hungry/.test(s)));
await a1.locator('button:has-text("始める")').click();
await page.waitForSelector('text=1 / 3', { timeout: 15000 });
const body = await page.textContent('body');
console.log('round started from generation:', lastReq?.pattern?.id === 'a1' && lastReq?.level === 1, '| frame label on the cue:', /型: I'm not that ~/.test(body), '| round title:', /やわらかい否定/.test(body));
await page.evaluate(() => window.__emit("I'm not that hungry", true));
await page.waitForSelector('text=お手本を', { timeout: 8000 });
console.log('scored:', /100%/.test(await page.textContent('body')));
await page.click('text=次へ');
await sleep(400);
console.log('situation item shows frame too:', /型: I'm not that ~/.test(await page.textContent('body')));
await page.click('text=やめる');
await page.waitForSelector('text=型で練習');
await sleep(300);
console.log('counts shown on the pattern row:', /全 3 問/.test(await page.locator('li[data-pattern="a1"]').textContent()));
// ---- Combination round: pick b8 + b10, start, both frames on the cue, then the pair shows up as a row.
await page.selectOption('select[aria-label="型 1"]', 'b8');
await page.selectOption('select[aria-label="型 2"]', 'b10');
await page.locator('[data-combo] button:has-text("始める")').first().click();
await page.waitForSelector('text=1 / 2', { timeout: 15000 });
const cb = await page.textContent('body');
console.log('combo request carries both patterns:', (lastReq?.patterns ?? []).map((x) => x.id).sort().join('+') === 'b10+b8' && lastReq?.level === 2, '| both frames on the cue:', /I feel like ~\s+\+\s+~, but ~/.test(cb), '| title:', /I feel like ~ \+ ~, but ~/.test(cb));
await page.evaluate(() => window.__emit("I feel like I'm getting sick, but I'll do my best", true));
await page.waitForSelector('text=お手本を', { timeout: 8000 });
console.log('combo answer scored:', /100%/.test(await page.textContent('body')));
await page.click('text=やめる');
await page.waitForSelector('text=型で練習');
await sleep(300);
const row = page.locator('li[data-combo-row="combo:b10+b8"]');
console.log('combo row listed with counts:', (await row.count()) === 1 && /全 2 問/.test(await row.textContent()));
await page.screenshot({ path: `${OUT}/90-patterns.png`, fullPage: true });
await fetch('http://127.0.0.1:8787/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ sttEngine: 'server', ttsEngine: 'server', uiLang: 'en' }) });
console.log('errors:', errors);
await browser.close();
