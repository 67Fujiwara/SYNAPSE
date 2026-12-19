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
await page.goto('http://127.0.0.1:5173/instant');
await page.waitForTimeout(1000);
await page.selectOption('select[aria-label="Repeats"]', '3');
if (byCue.size === 0) { await page.locator('button:has-text("Drills")').first().click(); await page.locator('button:has-text("Add starter set")').click(); await page.waitForSelector('text=/Added 10 drills|Nothing new/'); await loadItems(); }
await page.locator('button:has-text("Start")').first().click();
await page.waitForSelector('text=Japanese → English');
// Answer phase: Chrome's words show under the cue while Whisper is still working.
await page.waitForTimeout(700);
await page.evaluate(() => window.__emit('I worked', false));
await page.waitForTimeout(200);
const liveUnderCue = (await page.locator('.card p.text-lg').first().textContent().catch(() => '')) ?? '';
console.log('live words under the cue while answering:', /I worked/.test(liveUnderCue), `(${liveUnderCue.trim()})`);
await page.waitForSelector('text=Repeat the model answer', { timeout: 15000 });
const cue = (await page.textContent('.font-display.text-2xl.font-medium')).trim();
const ans = (byCue.get(cue) ?? '').replace(/\.$/, '');
await page.waitForTimeout(600);
const u0 = uploads;
const liveOn = await page.evaluate(() => Boolean(window.__rec && window.__rec.__on));
console.log('result shown | live recognizer running in the repeat phase:', liveOn, '| cue:', cue, '->', ans);
// Live words while speaking.
await page.evaluate((a) => window.__emit(a.split(' ').slice(0, 2).join(' '), false), ans);
await page.waitForTimeout(150);
console.log('interim words shown live:', (await page.textContent('body')).includes(ans.split(' ').slice(0, 2).join(' ')));
// One sentence split into two finals (Chrome does this) -> still one repeat.
const w = ans.split(' ');
await page.evaluate((a) => window.__emit(a, true), w.slice(0, 2).join(' '));
await page.waitForTimeout(100);
await page.evaluate((a) => window.__emit(a, true), w.slice(2).join(' '));
await page.waitForTimeout(300);
const dots1 = await page.locator('span.bg-lime.h-2\\.5').count();
console.log('split sentence counted once:', dots1 === 1, `(dots ${dots1})`);
// Two more said straight after each other, in one final.
await page.evaluate((a) => window.__emit(a + '. ' + a, true), ans);
await page.waitForTimeout(1500);
const body = await page.textContent('body');
console.log('three in a row -> auto-advanced to 2/10:', /2 \/ 10/.test(body), '| Whisper uploads during the repeat phase:', uploads - u0);
// Cue 2: Whisper hears nothing this time; the sentence Chrome heard becomes the answer.
await page.waitForTimeout(500);
whisperDeaf = true;
const cue2 = (await page.textContent('.font-display.text-2xl.font-medium')).trim();
const ans2 = (byCue.get(cue2) ?? 'I have two meetings today').replace(/\.$/, '');
await page.evaluate((a) => window.__emit(a.split(' ').slice(0, 2).join(' '), false), ans2);
await page.waitForTimeout(150);
await page.evaluate((a) => window.__emit(a, true), ans2);
await page.waitForSelector('text=Repeat the model answer', { timeout: 15000 });
const body2 = await page.textContent('body');
console.log('Whisper empty -> live transcript used as the answer:', body2.includes('You said: ' + ans2) || body2.includes(ans2), '| score', body2.match(/(\d+)%/)?.[0], '| uploads after cue 2 started', uploads);
whisperDeaf = false;
// Voice command: "next question" in the repeat phase moves on; "skip" while answering ends the cue.
await page.waitForTimeout(400);
await page.evaluate(() => window.__emit('next question', true));
await page.waitForTimeout(600);
console.log('"next question" -> 3/10:', /3 \/ 10/.test(await page.textContent('body')));
await page.waitForTimeout(500);
await page.evaluate(() => window.__emit('skip', true));
await page.waitForTimeout(600);
const b3 = await page.textContent('body');
console.log('"skip" while answering -> result (time\'s up):', /Time's up/.test(b3) && /Repeat the model answer/.test(b3));
await page.screenshot({ path: `${OUT}/80-live-repeat.png`, fullPage: true });
console.log('errors:', errors);
await fetch('http://127.0.0.1:8787/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ ttsEngine: 'server' }) });
await browser.close();
