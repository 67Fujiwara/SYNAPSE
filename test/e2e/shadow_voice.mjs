// Shadowing voice commands: "retry" wipes the attempt (or redoes it after a score), "next question" moves on.
// Browser engine path (commands through the main recognizer) and server engine path (commands through Chrome's recognition).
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
const API = 'http://127.0.0.1:8787';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = 'The customer wants the FAT next Friday.';
await fetch(`${API}/api/shadow/items`, { method: 'POST', headers: H, body: JSON.stringify({ items: [{ text: TEXT, source: 'manual' }, { text: 'We updated the BOM this morning.', source: 'manual' }] }) });
const browser = await chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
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
    const fakeSynth = { getVoices: () => [], speak: (u) => { setTimeout(() => u.onstart && u.onstart({}), 5); setTimeout(() => u.onend && u.onend({}), 60); }, cancel() {}, speaking: false, onvoiceschanged: null, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth });
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { throw Object.assign(new Error('no mic'), { name: 'NotAllowedError' }); };
  }, TOKEN);
  const page = await ctx.newPage();
  const sentence = async () => (await page.locator('.card.min-h-\\[120px\\] p').first().textContent()).trim();
  return { ctx, page, sentence };
}

// ---- Browser engine --------------------------------------------------------------------------
await fetch(`${API}/api/settings`, { method: 'PUT', headers: H, body: JSON.stringify({ sttEngine: 'browser', ttsEngine: 'browser', uiLang: 'en', silenceSec: 0.6 }) });
let s = await open();
await s.page.goto('http://127.0.0.1:5173/shadow');
await s.page.waitForSelector('h1:has-text("Shadow")');
await s.page.locator(`button:has-text("${TEXT}")`).first().click();
await s.page.waitForSelector('button:has-text("Shadow")');
await s.page.click('button:has-text("Shadow")');
await s.page.click('button:has-text("Speak")');
await sleep(300);
await s.page.evaluate(() => window.__emit('I like coffee a lot', true));
await sleep(200);
let body = await s.page.textContent('body');
console.log('wrong words heard:', /coffee a lot/.test(body));
await s.page.evaluate(() => window.__emit('retry', true));
await sleep(300);
body = await s.page.textContent('body');
console.log('"retry" mid-attempt wipes the words and keeps listening:', !/coffee a lot/.test(body) && /say it again/i.test(body) && (await s.page.locator('button:has-text("Listening")').count()) === 1);
await s.page.evaluate((t) => window.__emit(t, true), TEXT.replace(/\.$/, ''));
await s.page.waitForSelector('text=Score', { timeout: 8000 });
body = await s.page.textContent('body');
console.log('scored after retry:', Number(body.match(/(\d+)%/)?.[1]) >= 90, '| mic kept open for commands:', await s.page.evaluate(() => Boolean(window.__rec && window.__rec.__on)));
// "retry" after a score redoes the attempt.
await s.page.evaluate(() => window.__emit('try again', true));
await sleep(500);
console.log('"try again" after a score starts a new attempt:', (await s.page.locator('button:has-text("Listening")').count()) === 1 && (await s.page.locator('text=Score').count()) === 0);
await s.page.evaluate((t) => window.__emit(t, true), TEXT.replace(/\.$/, ''));
await s.page.waitForSelector('text=Score', { timeout: 8000 });
const before = await s.sentence();
await s.page.evaluate(() => window.__emit('next question', true));
await sleep(600);
const after = await s.sentence();
console.log('"next question" moves to the next sentence:', before !== after && after.length > 5, `(${after})`);
await s.ctx.close();

// ---- Server engine (PC): Chrome's recognition listens for commands from the start -----------
await fetch(`${API}/api/settings`, { method: 'PUT', headers: H, body: JSON.stringify({ sttEngine: 'server', ttsEngine: 'browser' }) });
s = await open();
await s.page.goto('http://127.0.0.1:5173/shadow');
await s.page.waitForSelector('h1:has-text("Shadow")');
await s.page.locator(`button:has-text("${TEXT}")`).first().click();
await s.page.waitForSelector('button:has-text("Shadow")');
await sleep(400);
console.log('server engine: command recognizer running on open:', await s.page.evaluate(() => Boolean(window.__rec && window.__rec.__on)));
const b0 = await s.sentence();
await s.page.evaluate(() => window.__emit('next question', true));
await sleep(600);
console.log('server engine: "next question" moves on:', (await s.sentence()) !== b0);
await s.ctx.close();
await fetch(`${API}/api/settings`, { method: 'PUT', headers: H, body: JSON.stringify({ ttsEngine: 'server', sttEngine: 'server' }) });
console.log('errors:', errors);
await browser.close();
