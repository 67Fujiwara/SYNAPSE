// PC path: Whisper (fake mic) answers the cue; the repeat phase then runs on Chrome's own recognition
// (faked here), so three repeats said in a row each count and the live words show while speaking.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers';
  const d = fs.readdirSync(base).find((x) => x.startsWith('chromium-'));
  return `${base}/${d}/chrome-linux/chrome`;
}
const [OUT, WAV, TOKEN] = [process.argv[2], process.argv[3], process.argv[4]];
const H = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let byCue = new Map();
const loadItems = async () => { const items = await (await fetch('http://127.0.0.1:8787/api/instant/items?level=1', { headers: H })).json(); byCue = new Map(items.map((i) => [i.cue, i.answer])); };
await loadItems();
const browser = await chromium.launch({ executablePath: chromePath(),
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`, '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 }, permissions: ['microphone'] });
const errors = [];
ctx.on('page', (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/500|501|404|401/.test(m.text())) errors.push(m.text()); }); });
await ctx.addInitScript((token) => {
  try { localStorage.setItem('synapse.token', token); } catch {}
  class FakeRec extends EventTarget {
    constructor() { super(); window.__rec = this; }
    start() { this.__on = true; setTimeout(() => this.onstart && this.onstart(new Event('s')), 0); }
    stop() { this.__on = false; this.onend && this.onend(new Event('e')); }
    abort() { this.__on = false; this.onend && this.onend(new Event('e')); }
  }
  window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
  window.__emit = (text, isFinal) => { const r = window.__rec; if (!r || !r.onresult || !r.__on) return false; if (isFinal === false && r.onspeechstart) r.onspeechstart(new Event('x')); r.onresult({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text, confidence: 0.9 }, length: 1 }] }); if (isFinal && r.onspeechend) r.onspeechend(new Event('y')); return true; };
  const fakeSynth = { getVoices: () => [], speak: (u) => setTimeout(() => u.onend && u.onend({}), 30), cancel() {}, speaking: false, onvoiceschanged: null, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
}, TOKEN);
let uploads = 0;
let page;
let whisperDeaf = false; // when true, Whisper returns nothing (the live transcript must step in)
await ctx.route('**/api/transcribe', async (r) => {
  uploads++;
  const cue = await page.textContent('.font-display.text-2xl.font-medium').catch(() => '');
  await sleep(300);
  await r.fulfill({ json: { text: whisperDeaf ? '' : (byCue.get(cue?.trim()) ?? 'I have two meetings today').replace(/\.$/, ''), engine: 'mock' } });
});
await fetch('http://127.0.0.1:8787/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ sttEngine: 'server', ttsEngine: 'browser', uiLang: 'en', silenceSec: 1.0, micSensitivity: 'normal' }) });
page = await ctx.newPage();
// Practice bookkeeping: every attempt carries the seconds spoken; the repeat phase posts its own seconds/words.
const attemptPosts = []; const practicePosts = [];
page.on('request', (rq) => {
  if (rq.method() !== 'POST') return;
  if (rq.url().endsWith('/api/instant/attempts')) attemptPosts.push(JSON.parse(rq.postData() || '{}'));
  if (rq.url().endsWith('/api/practice')) practicePosts.push(JSON.parse(rq.postData() || '{}'));
});
await page.goto('http://127.0.0.1:5173/instant');
await page.waitForTimeout(1000);
await page.selectOption('select[aria-label="Repeats"]', '3');
if (byCue.size === 0) { await page.locator('button:has-text("Drills")').first().click(); await page.locator('button:has-text("Add starter set")').click(); await page.waitForSelector('text=/Added 10 drills|Nothing new/'); await loadItems(); }
const cueText = async () => (await page.textContent('.font-display.text-2xl.font-medium')).trim();
const answerFor = (cue) => (byCue.get(cue) ?? 'I have two meetings today').replace(/\.$/, '');
const inResult = async () => /Repeat the model answer/.test(await page.textContent('body'));
const untilResult = async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await inResult()) return Date.now() - t0; await sleep(40); } return -1; };

// ---- Cue 1: Whisper deaf throughout. Wrong sentence -> "retry" wipes it -> right sentence judged at once from Chrome's text.
whisperDeaf = true;
await page.locator('button:has-text("Start")').first().click();
await page.waitForSelector('text=Quit round'); // the cue header varies by kind (Japanese → English / Transform / Situation)
await page.waitForTimeout(700);
const cue1 = await cueText();
const ans1 = answerFor(cue1);
await page.evaluate(() => window.__emit('I like', false));
await page.waitForTimeout(150);
const liveUnderCue = (await page.locator('.card p.text-lg').first().textContent().catch(() => '')) ?? '';
console.log('live words under the cue while answering:', /I like/.test(liveUnderCue), `(${liveUnderCue.trim()})`);
await page.evaluate(() => window.__emit('I like coffee a lot', true));
await page.waitForTimeout(400);
const shownWrong = (await page.locator('.card p.text-lg').first().textContent().catch(() => '')) ?? '';
await page.evaluate(() => window.__emit('retry', true));
await page.waitForTimeout(300);
const afterRetry = await page.locator('.card p.text-lg').count();
const noteShown = /say it again/i.test(await page.textContent('body'));
console.log('"retry" wipes the attempt:', /coffee a lot/.test(shownWrong) && afterRetry === 0 && !(await inResult()), '| confirmation shown:', noteShown);
const tSay = Date.now();
await page.evaluate((a) => window.__emit(a, true), ans1);
const dt = await untilResult(3000);
const b1 = await page.textContent('body');
console.log('right sentence after retry -> result at once (no Whisper wait):', dt >= 0 && dt < 900, `(${dt} ms)`, '| score', b1.match(/(\d+)%/)?.[0], '| cue:', cue1, '->', ans1);
await page.waitForTimeout(600);
const liveOn = await page.evaluate(() => Boolean(window.__rec && window.__rec.__on));
console.log('live recognizer running in the repeat phase:', liveOn);

// ---- Repeat phase: live words, split sentence counts once, several in a row count, auto-advance.
const w = ans1.split(' ');
await page.evaluate((a) => window.__emit(a.split(' ').slice(0, 2).join(' '), false), ans1);
await page.waitForTimeout(150);
console.log('interim words shown live:', (await page.textContent('body')).includes(w.slice(0, 2).join(' ')));
await page.evaluate((a) => window.__emit(a, true), w.slice(0, 2).join(' '));
await page.waitForTimeout(100);
await page.evaluate((a) => window.__emit(a, true), w.slice(2).join(' '));
await page.waitForTimeout(300);
const dots1 = await page.locator('span.bg-lime.h-2\\.5').count();
console.log('split sentence counted once:', dots1 === 1, `(dots ${dots1})`);
await page.evaluate((a) => window.__emit(a + '. ' + a, true), ans1);
await page.waitForTimeout(1500);
console.log('three in a row -> auto-advanced to 2/10:', /2 \/ 10/.test(await page.textContent('body')));

// ---- Cue 2: Whisper deaf, Chrome hears a WRONG sentence -> judged on it after the bounded wait (not stuck).
await page.waitForTimeout(500);
await page.evaluate(() => window.__emit('this is the wrong sentence entirely', true));
const dt2 = await untilResult(5000);
const b2 = await page.textContent('body');
console.log('wrong sentence, Whisper silent -> judged after the bounded wait:', dt2 > 1500 && dt2 < 4000, `(${dt2} ms)`, '| passed?', !/\b(7[0-9]|8[0-9]|9[0-9]|100)%/.test(b2.match(/(\d+)%/)?.[0] ?? '0%'));

// ---- Voice commands: "next question" in the repeat phase; "skip" while answering.
whisperDeaf = false;
await page.waitForTimeout(400);
await page.evaluate(() => window.__emit('next question', true));
await page.waitForTimeout(600);
console.log('"next question" -> 3/10:', /3 \/ 10/.test(await page.textContent('body')));
await page.waitForTimeout(500);
await page.evaluate(() => window.__emit('skip', true));
await page.waitForTimeout(600);
const b3 = await page.textContent('body');
console.log('"skip" while answering -> result (time\'s up):', /Time's up/.test(b3) && /Repeat the model answer/.test(b3));
// ---- Cue 4: Whisper answers normally (fake mic burst) while Chrome heard nothing -> still works.
await page.evaluate(() => window.__emit('next question', true));
await page.waitForTimeout(400);
const dt4 = await untilResult(15000);
console.log('Whisper-only answer still judged (Chrome silent):', dt4 >= 0, `(${dt4} ms)`, '| uploads', uploads);
// ---- Repeat phase with Chrome silent (mishearing voice / no network): the fake mic's next bursts reach Whisper,
// which counts the three repeats and the round moves on. Before, Whisper stayed muted here and nothing ever counted.
const tR = Date.now();
let moved = false;
while (Date.now() - tR < 18000) { if (/5 \/ 10/.test(await page.textContent('body'))) { moved = true; break; } await sleep(200); }
console.log('Chrome silent in the repeat phase -> Whisper counts 3 repeats -> 5/10:', moved, `(${((Date.now() - tR) / 1000).toFixed(1)} s)`);
await page.screenshot({ path: `${OUT}/80-live-repeat.png`, fullPage: true });
await page.waitForTimeout(400);
const spokenOk = attemptPosts.length >= 3 && attemptPosts.every((a) => typeof a.durationSec === 'number') && attemptPosts.some((a) => a.durationSec > 0);
const rep = practicePosts.find((p) => p.words > 0);
console.log('attempts carry seconds spoken:', spokenOk, `(${attemptPosts.map((a) => a.durationSec).join(', ')})`, '| repeat phase posted practice (3 repeats, words > 0, sec <= 18):', Boolean(rep) && rep.words >= 3 * w.length && rep.sec <= 18, JSON.stringify(practicePosts));
console.log('errors:', errors);
await fetch('http://127.0.0.1:8787/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ ttsEngine: 'server' }) });
await browser.close();
