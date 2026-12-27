import type { RecognitionResult, Recognizer, VadOptions } from './types';
import type { MicSensitivity } from '@shared/types';
import { api } from '../api/client';
import { INTERIM_MAX_FAILS, interimDue } from './interim';

/**
 * Server-side recognizer: records with MediaRecorder and posts the clip to
 * /api/transcribe (Whisper on Workers AI or an external API).
 *
 * A small voice-activity detector (RMS of the mic signal) ends the clip after
 * `silenceMs` of quiet following speech, so it works hands-free like the
 * browser recognizer. With keepAlive on, it starts a new clip after each one.
 * Works wherever MediaRecorder does (iOS Chrome/Safari record audio/mp4).
 */
// iOS only lets getUserMedia / AudioContext start inside a tap. Screens that start the mic
// later (after a state update or a fetch) call primeMic() in the tap and the recognizer
// picks up the result here.
let primedStream: Promise<MediaStream> | null = null;
let primedCtx: AudioContext | null = null;

export function primeMic() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
  if (!primedStream) {
    primedStream = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    primedStream.catch(() => {
      primedStream = null;
    });
  }
  try {
    if (!primedCtx || primedCtx.state === 'closed') primedCtx = new AudioContext();
    if (primedCtx.state === 'suspended') void primedCtx.resume();
  } catch {
    primedCtx = null;
  }
}

function takePrimedStream(): Promise<MediaStream> | null {
  const p = primedStream;
  primedStream = null;
  return p;
}
function takePrimedCtx(): AudioContext | null {
  const c = primedCtx;
  primedCtx = null;
  return c;
}

/** Mic sensitivity presets (settings → speech input). 'low' is tuned for an earphone mic outdoors. */
export const VAD_PRESETS: Record<MicSensitivity, Required<VadOptions>> = {
  high: { minThreshold: 0.012, startFrames: 4, floorMult: 3, floorCap: 0.02, minVoicedMs: 500, maxMs: 45_000, strict: false },
  normal: { minThreshold: 0.02, startFrames: 5, floorMult: 4, floorCap: 0.03, minVoicedMs: 600, maxMs: 45_000, strict: false },
  // Street / train: speech must stand well above the ambient percentile and last longer,
  // clips are capped so endless noise can't become a 45 s upload, and the server applies its strict gate.
  low: { minThreshold: 0.05, startFrames: 8, floorMult: 4, floorCap: 0.1, minVoicedMs: 800, maxMs: 20_000, strict: true },
};

/** Frames (50 ms each) of unbroken loud sound after which it counts as ambient noise, not speech. */
const STEADY_NOISE_FRAMES = 160;
/** Frames (50 ms each) the noise-floor percentile looks back over: 2 s. */
const FLOOR_WINDOW = 40;

export class ServerRecognizer implements Recognizer {
  readonly supported: boolean;
  private rec: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private vadTimer: number | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private speechAt = 0; // when speech was first detected in this clip
  private lastLoudAt = 0;
  private loudMs = 0; // total time above threshold in this clip
  private loudRun = 0; // consecutive loud frames (to ignore clicks and bumps)
  private noiseFloor = 0.01;
  private minThreshold = 0.02;
  private startFrames = 5;
  private floorMult = 4;
  private floorCap = 0.03;
  private hist: number[] = new Array<number>(FLOOR_WINDOW).fill(-1);
  private histPos = 0;
  private minVoicedMs = 600;
  private strict = false;
  private muted = false;
  private discard = false; // drop the current clip in finish()
  private keepAlive = false;
  private wantListening = false;
  private busy = 0; // uploads in flight
  // Interim previews: while a clip is being spoken, the audio so far is transcribed every little while
  // (see interim.ts), so phones without browser recognition still show words as they are said.
  private interim = true;
  private clipGen = 0; // bumped per clip; a preview that comes back for an older clip is dropped
  private previewInFlight = false;
  private previewPending = false; // requestData() asked, waiting for ondataavailable
  private previewAt = 0; // when the last preview was requested
  private previewFails = 0;
  /** The AI's last line, sent with each clip so Whisper knows the context. */
  context = '';
  /** Last clip that was sent (for the "play what the mic heard" debug button). */
  lastClip: Blob | null = null;
  /** DOMException name of the last getUserMedia failure (NotAllowedError, NotFoundError, …) for diagnostics. */
  lastMicError: string | null = null;
  onClip: (blob: Blob, text: string) => void = () => {};

  private resultCb: (r: RecognitionResult) => void = () => {};
  private speechStartCb: () => void = () => {};
  private speechEndCb: () => void = () => {};
  private errorCb: (code: string) => void = () => {};
  private stateCb: (listening: boolean) => void = () => {};
  private levelCb: (level: number) => void = () => {};

  constructor(
    private silenceMs = 1200,
    private maxMs = 45_000,
  ) {
    this.supported = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  }

  setSilence(ms: number) {
    this.silenceMs = ms;
  }

  setVad(opts: VadOptions) {
    if (opts.minThreshold !== undefined) this.minThreshold = opts.minThreshold;
    if (opts.startFrames !== undefined) this.startFrames = opts.startFrames;
    if (opts.floorMult !== undefined) this.floorMult = opts.floorMult;
    if (opts.floorCap !== undefined) this.floorCap = opts.floorCap;
    if (opts.minVoicedMs !== undefined) this.minVoicedMs = opts.minVoicedMs;
    if (opts.maxMs !== undefined) this.maxMs = opts.maxMs;
    if (opts.strict !== undefined) this.strict = opts.strict;
  }

  /** End the current clip without sending it. A new clip starts if keepAlive is on. */
  discardClip() {
    if (!this.rec) return;
    this.discard = true;
    this.endClip();
  }

  setMuted(on: boolean) {
    if (this.muted === on) return;
    this.muted = on;
    // Either way the clip in progress holds audio we don't want (our own playback, or its tail).
    this.discardClip();
    if (!on) {
      // Start the floor afresh: whatever leaked through during playback is not the room.
      this.hist.fill(-1);
      this.histPos = 0;
      if (this.wantListening && !this.rec) this.start();
    }
  }

  onLevel(cb: (level: number) => void) {
    this.levelCb = cb;
  }

  setInterim(on: boolean) {
    this.interim = on;
  }

  private pickMime(): string | undefined {
    return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
  }

  start() {
    this.wantListening = true;
    this.released = false;
    if (this.rec) return;
    void (async () => {
      try {
        this.stream ??= await (takePrimedStream() ?? navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }));
      } catch (e) {
        this.lastMicError = e instanceof Error ? `${e.name}${e.message ? ': ' + e.message : ''}` : String(e);
        this.wantListening = false;
        this.errorCb('not-allowed');
        return;
      }
      if (!this.wantListening) return; // stopped while waiting for permission
      const mime = this.pickMime();
      const rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      this.rec = rec;
      this.chunks = [];
      this.speechAt = 0;
      this.loudMs = 0;
      this.loudRun = 0;
      this.clipGen += 1;
      this.previewAt = 0;
      this.previewPending = false;
      this.previewFails = 0;
      const gen = this.clipGen;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) this.chunks.push(e.data);
        // A requestData() snapshot landed: everything recorded so far is in `chunks` (header first), send it as a preview.
        if (this.previewPending && this.rec === rec) {
          this.previewPending = false;
          void this.sendPreview(gen, rec.mimeType);
        }
      };
      rec.onstop = () => void this.finish(rec.mimeType);
      // No timeslice: the clip stays one container. Previews only ask for the data so far (requestData),
      // which keeps the final file intact even where chunked recording is shaky (mp4 on iOS).
      rec.start();
      this.startedAt = Date.now();
      this.stateCb(true);
      this.startVad();
    })();
  }

  /** Stop the current clip (it is transcribed) and don't start another until start() is called. */
  stop() {
    this.wantListening = false;
    this.endClip();
  }

  private endClip() {
    this.stopVad();
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    this.previewPending = false;
    if (this.speechAt) this.speechEndCb();
    this.stateCb(false);
    if (rec.state !== 'inactive') rec.stop(); // -> onstop -> finish()
  }

  // ---- voice activity detection ------------------------------------------------------------
  private startVad() {
    if (!this.stream) return;
    try {
      this.ctx ??= takePrimedCtx() ?? new AudioContext();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      if (!this.analyser) {
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 1024;
        this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);
      }
    } catch {
      return; // no VAD: the caller's hard stop / tap still works
    }
    const buf = new Float32Array(this.analyser.fftSize);
    this.lastLoudAt = Date.now();
    this.vadTimer = window.setInterval(() => {
      if (!this.analyser || !this.rec) return;
      this.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      // Adaptive floor: follow quiet levels slowly, never above a sane cap.
      // Noise floor = the 20th percentile of the last two seconds. Speech has pauses, so it leaves the
      // percentile alone; a street or a train fills the window and lifts it (then speech must stand floorMult
      // above it). A smoothed average would learn the voice itself and climb out of its own reach.
      // Muted = the app is playing audio the mic can hear. That must not teach the floor, or the
      // threshold sits at playback level for the next two seconds and swallows the learner's reply.
      if (!this.muted) {
        this.hist[this.histPos] = rms;
        this.histPos = (this.histPos + 1) % FLOOR_WINDOW;
      }
      const sorted = this.hist.filter((v) => v >= 0).sort((a, b) => a - b);
      const p20 = sorted.length ? sorted[Math.floor(sorted.length * 0.2)] : rms;
      this.noiseFloor = Math.min(this.floorCap, p20);
      const threshold = Math.max(this.minThreshold, this.noiseFloor * this.floorMult);
      this.levelCb(Math.min(1, rms / (threshold * 2)));
      const now = Date.now();
      if (this.muted) {
        this.loudRun = 0;
        return;
      }
      if (rms > threshold) {
        this.lastLoudAt = now;
        this.loudRun += 1;
        this.loudMs += 50;
        // Speech breathes; sound that stays loud for 8 s straight is a street, a fan or a train.
        // Learn it as the new floor and forget the "speech" it pretended to be.
        if (this.loudRun >= STEADY_NOISE_FRAMES) {
          this.hist.fill(rms);
          this.noiseFloor = Math.min(this.floorCap, rms);
          this.loudRun = 0;
          this.speechAt = 0;
          this.loudMs = 0;
          this.discard = true;
          this.endClip(); // a fresh clip starts (keepAlive) with the raised floor
          return;
        }
        // Speech starts only after sustained sound (startFrames x 50 ms), not on a click or a bump.
        if (!this.speechAt && this.loudRun >= this.startFrames) {
          this.speechAt = now;
          this.speechStartCb();
        }
      } else {
        this.loudRun = 0;
      }
      if (this.speechAt && now - this.lastLoudAt > this.silenceMs) {
        this.endClip(); // speech, then silence -> done
        return;
      }
      if (now - this.startedAt > this.maxMs) {
        this.endClip();
        return;
      }
      this.maybePreview(now);
    }, 50);
  }

  // ---- interim previews ----------------------------------------------------------------------
  /** Ask the recorder for the audio so far when a preview is due (the upload happens in ondataavailable). */
  private maybePreview(now: number) {
    const rec = this.rec;
    if (!this.interim || !rec || !this.speechAt || this.muted) return;
    if (this.previewInFlight || this.previewPending || this.previewFails >= INTERIM_MAX_FAILS) return;
    if (!interimDue(now - this.speechAt, this.previewAt ? now - this.previewAt : Infinity)) return;
    if (rec.state !== 'recording') return;
    this.previewAt = now;
    this.previewPending = true;
    try {
      rec.requestData();
    } catch {
      this.previewPending = false;
      this.previewFails = INTERIM_MAX_FAILS; // this recorder can't snapshot: no previews for this clip
    }
  }

  private async sendPreview(gen: number, mime: string) {
    const blob = new Blob(this.chunks, { type: mime || 'audio/webm' });
    if (blob.size < 1000) return;
    this.previewInFlight = true;
    this.busy += 1;
    try {
      const text = await api.transcribe(blob, this.context, this.strict, true);
      // The clip ended (its final transcript wins) or a new one began meanwhile: this preview is stale.
      if (gen !== this.clipGen || !this.rec) return;
      if (text) this.resultCb({ final: '', interim: text, clipStartedAt: this.speechAt || this.startedAt });
    } catch {
      this.previewFails += 1; // quietly: the final clip still goes through the normal path
    } finally {
      this.previewInFlight = false;
      this.busy -= 1;
      this.releaseMic();
    }
  }

  private stopVad() {
    if (this.vadTimer !== null) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
  }

  // ---- upload --------------------------------------------------------------------------------
  private async finish(mime: string) {
    const blob = new Blob(this.chunks, { type: mime || 'audio/webm' });
    this.chunks = [];
    const clipStartedAt = this.speechAt || this.startedAt;
    if (this.discard) {
      this.discard = false;
      this.speechAt = 0;
      this.loudMs = 0;
      if (this.wantListening && this.keepAlive && !this.muted) this.start();
      else if (this.wantListening && this.keepAlive) {
        /* muted: a new clip starts on unmute */
      } else this.releaseMic();
      return;
    }
    // Without VAD we trust the caller; with it we need real voiced time (>= 600 ms), not a cough.
    const hadSpeech = !this.analyser || (this.speechAt > 0 && this.loudMs >= this.minVoicedMs);
    const next = () => {
      if (this.wantListening && this.keepAlive) this.start();
      else this.releaseMic();
    };
    if (!hadSpeech || Date.now() - this.startedAt < 400 || blob.size < 1000) {
      // Nothing worth sending: still tell the screen, or "tap, say nothing, tap" would wait for a transcript forever.
      this.onClip(blob, '');
      this.resultCb({ final: '', interim: '', clipStartedAt });
      return next();
    }
    this.busy += 1;
    this.lastClip = blob;
    try {
      const text = await api.transcribe(blob, this.context, this.strict);
      this.onClip(blob, text);
      this.resultCb({ final: text, interim: '', clipStartedAt }); // empty text = the server heard nothing
    } catch (e) {
      this.errorCb(e instanceof Error ? e.message : 'transcribe-failed');
    } finally {
      this.busy -= 1;
      next();
    }
  }

  /** Give the microphone back (end of a session / screen). */
  release() {
    this.stop();
    this.released = true;
    this.releaseMic();
  }
  private released = false;

  private releaseMic() {
    if (this.rec || this.busy > 0 || this.wantListening || !this.released) return;
    this.stopVad();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.analyser = null;
    void this.ctx?.close();
    this.ctx = null;
  }

  setKeepAlive(on: boolean) {
    this.keepAlive = on;
  }
  onResult(cb: (r: RecognitionResult) => void) {
    this.resultCb = cb;
  }
  onSpeechStart(cb: () => void) {
    this.speechStartCb = cb;
  }
  onSpeechEnd(cb: () => void) {
    this.speechEndCb = cb;
  }
  onError(cb: (code: string) => void) {
    this.errorCb = cb;
  }
  onStateChange(cb: (listening: boolean) => void) {
    this.stateCb = cb;
  }
}
