import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Clock, Mic, SkipForward, Volume2, X } from 'lucide-react';
import type { InstantItem } from '@shared/types';
import { INSTANT_MASTER_COUNT, type LevelSpec } from '@shared/instant';
import { Button } from '@/components/ui/Button';
import { useT } from '@/i18n';
import { useSettings } from '@/features/settings/SettingsProvider';
import { useServerStt } from '@/features/conversation/useServerStt';
import { WebSpeechRecognizer } from '@/lib/speech/recognition';
import { ServerRecognizer, VAD_PRESETS } from '@/lib/speech/server-recognizer';
import type { Recognizer, Synthesizer } from '@/lib/speech/types';
import { scoreAnswer, type ScoreResult } from '@/lib/instant/score';
import { countRepeats } from '@/lib/instant/repeat';
import { isNextCommand, isRetryCommand } from '@/lib/instant/commands';
import { patternsOfTopic } from '@shared/patterns';
import { cx } from '@/lib/util';
import { isIOS } from '@/lib/speech/platform';
import type { AttemptInput } from './useInstantDeck';

type Phase = 'cue' | 'speaking' | 'result' | 'done';
/** What the mic is doing right now (shown under the cue and in the repeat box). */
type MicStatus = 'idle' | 'speaking' | 'transcribing';
/** Grace given back when a noise burst ate the clock. */
const NOISE_GRACE_SEC = 1.5;
/** PC: how long to wait for Whisper after Chrome heard a (non-passing) sentence before judging on Chrome's text. */
/** One repeat is credited with at most this many seconds of speaking (the rest was a pause). */
const REPEAT_MAX_SEC = 6;
const LIVE_WAIT_MS = 2500;
/** …but never judge on Chrome's words while Whisper is still hearing or transcribing a clip (up to this long). */
const LIVE_WAIT_MAX_MS = 12_000;
/** Server engine: a clip that does not pass yet waits this long for a continuation ("I … was a control panel"). */
const CONTINUE_WAIT_MS = 1500;
/** Repeat phase: the same utterance heard by both engines counts once (the second report inside this window is dropped). */
const REPEAT_DUP_MS = 2500;

export interface RoundEntry {
  item: InstantItem;
  score: number;
  latencySec: number;
  passed: boolean;
  timedOut: boolean;
  masteredCount: number;
}

interface RepeatEntry {
  text: string;
  score: number;
  count: number;
}

export function Drill({
  items,
  spec,
  extraSec,
  repeatTarget,
  onPractice,
  synth,
  onAttempt,
  onExit,
}: {
  items: InstantItem[];
  spec: LevelSpec;
  /** Extra seconds added to the level's limit ("relaxed" switch). */
  extraSec: number;
  /** How many clean repeats of the model answer move on to the next cue (1–3). */
  repeatTarget: number;
  /** Spoken practice in the repeat phase (seconds, words): the day's totals should count it. */
  onPractice?: (p: { sec: number; words: number }) => void;
  /** Created and unlocked by the page inside the tap that started the round (iOS). */
  synth: Synthesizer;
  onAttempt: (a: AttemptInput) => Promise<{ item: InstantItem; bonusXp: number }>;
  onExit: () => void;
}) {
  const { t } = useT();
  const { settings } = useSettings();
  const limitSec = spec.limitSec + extraSec;
  const server = useDrillEngine() === 'server';

  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('cue');
  const [mic, setMic] = useState<MicStatus>('idle');
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState('');
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [latency, setLatency] = useState(0);
  const [timedOut, setTimedOut] = useState(false);
  const [repeats, setRepeats] = useState(0);
  const [repeatLog, setRepeatLog] = useState<RepeatEntry[]>([]);
  /** Words heard so far in the current repeat (live engine only). */
  const [repeatLive, setRepeatLive] = useState('');
  const [remaining, setRemaining] = useState(limitSec);
  const [listening, setListening] = useState(false);
  // "Mic on" is the OR of the two recognizers, and a drop is shown only after it has lasted a moment:
  // each engine reports off/on at every clip boundary, which flickered the indicator.
  const micSrc = useRef({ server: false, live: false });
  const micOffTimer = useRef<number | null>(null);
  const reportMic = (src: 'server' | 'live', on: boolean) => {
    micSrc.current[src] = on;
    const any = micSrc.current.server || micSrc.current.live;
    if (any) {
      if (micOffTimer.current !== null) window.clearTimeout(micOffTimer.current);
      micOffTimer.current = null;
      setListening(true);
    } else if (micOffTimer.current === null) {
      micOffTimer.current = window.setTimeout(() => {
        micOffTimer.current = null;
        if (!micSrc.current.server && !micSrc.current.live) setListening(false);
      }, 600);
    }
  };
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Short confirmation under the cue ("OK, say it again"). */
  const [note, setNote] = useState<string | null>(null);
  const [log, setLog] = useState<RoundEntry[]>([]);
  const [xp, setXp] = useState(0);

  const item = items[idx];
  const phaseRef = useRef<Phase>('cue');
  const itemRef = useRef(item);
  const t0 = useRef(0); // cue shown (performance.now)
  const cueAt = useRef(0); // cue shown (Date.now) — clips that began earlier belong to the previous screen
  const deadline = useRef(0); // performance.now() when the clock runs out
  const speechAt = useRef(0);
  const heardRef = useRef('');
  const finishTimer = useRef<number | null>(null);
  const limitTimer = useRef<number | null>(null);
  const noiseTimer = useRef<number | null>(null);
  const tick = useRef<number | null>(null);
  const playingRef = useRef(false);
  const repeatsRef = useRef(0);
  // Repeat-phase practice: when the last repeat was counted (performance.now) and what has been spoken since the cue.
  const repeatMark = useRef(0);
  const practiceSec = useRef(0);
  const practiceWords = useRef(0);
  const logRef = useRef<RoundEntry[]>([]);

  const recognizer: Recognizer = useMemo(() => {
    if (!server) return new WebSpeechRecognizer('en-US');
    // One sentence per clip: a short silence ends it (capped at 1 s however the conversation is tuned).
    const r = new ServerRecognizer(Math.round(Math.min(1.0, Math.max(0.7, settings.silenceSec)) * 1000));
    // The user's sensitivity preset, but never looser than the drill's own floor: a false start costs the clock.
    const p = VAD_PRESETS[settings.micSensitivity];
    r.setVad({ ...p, minThreshold: Math.max(0.03, p.minThreshold), startFrames: Math.max(6, p.startFrames) });
    return r;
  }, [server, settings.silenceSec, settings.micSensitivity]);

  /**
   * Repeat phase on a PC: Chrome's own recognition hears words as they are spoken, so a repeat counts the
   * moment the sentence is finished and several repeats in a row each count. Whisper (the server engine)
   * only answers after a pause, which felt dead when echoing a line three times. Not on iPhone (no API).
   */
  const liveRec = useMemo(() => {
    if (!server) return null;
    const r = new WebSpeechRecognizer('en-US');
    return r.supported ? r : null;
  }, [server]);
  // Live words while speaking: Chrome's engine on a PC, Whisper previews everywhere else (phones).
  useEffect(() => {
    recognizer.setInterim?.(settings.liveWords && !liveRec);
  }, [recognizer, liveRec, settings.liveWords]);
  const liveBuf = useRef('');
  const liveTimer = useRef<number | null>(null);
  /** What Whisper's mic is doing right now: a clip being spoken or uploaded will bring words of its own. */
  const serverState = useRef<'idle' | 'speaking' | 'transcribing'>('idle');
  /** Last counted repeat (which engine, when): the other engine's report of the same words is a duplicate. */
  const lastCounted = useRef<{ at: number; engine: 'live' | 'server' | '' }>({ at: 0, engine: '' });
  /** PC answer phase: Chrome's sentence is in, Whisper's is not yet — judge on Chrome's after LIVE_WAIT_MS. */
  const liveWait = useRef<number | null>(null);
  const noteTimer = useRef<number | null>(null);
  /** Answer phase on a PC: what Chrome heard so far (shown live; used as the answer if Whisper comes back empty). */
  const liveHeard = useRef('');

  const setPhaseBoth = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };
  const clearTimer = (ref: { current: number | null }, interval = false) => {
    if (ref.current !== null) (interval ? window.clearInterval : window.clearTimeout)(ref.current);
    ref.current = null;
  };
  const clearTimers = () => {
    clearTimer(finishTimer);
    clearTimer(limitTimer);
    clearTimer(noiseTimer);
    clearTimer(liveWait);
    clearTimer(tick, true);
  };
  const flash = (text: string) => {
    setNote(text);
    clearTimer(noteTimer);
    noteTimer.current = window.setTimeout(() => setNote(null), 1800);
  };
  /** Whisper's text and Chrome's text are both transcripts of the same words: judge on whichever matches better. */
  const bestHeard = () => {
    const w = heardRef.current.trim();
    const l = liveHeard.current.trim();
    if (!l) return w;
    if (!w) return l;
    return scoreAnswer(itemRef.current, w).score >= scoreAnswer(itemRef.current, l).score ? w : l;
  };

  /** Mute the mic while the model answer plays so the playback is never transcribed. */
  const playAnswer = useCallback(
    async (text: string) => {
      playingRef.current = true;
      setPlaying(true);
      recognizer.setMuted(true);
      liveRec?.stop(); // never let the playback count as a repeat
      try {
        await synth.speak(text, { rate: settings.rate, voice: settings.voice });
      } finally {
        playingRef.current = false;
        setPlaying(false);
        repeatMark.current = performance.now();
        if (liveRec && phaseRef.current === 'result') {
          // PC: Chrome's live engine shows the words and counts a repeat the moment it is finished.
          liveBuf.current = '';
          setRepeatLive('');
          liveRec.setKeepAlive(true);
          liveRec.start();
        }
        // Whisper listens as well (on a PC as the backup: when Chrome mishears a voice or has no
        // network, the repeats still count — the same report from both engines is counted once).
        recognizer.setMuted(false);
        recognizer.start(); // idempotent; belt and braces after the unmute
      }
    },
    [recognizer, liveRec, synth, settings.rate, settings.voice],
  );

  /** One repeat heard (a final chunk): count it now if it already matches; otherwise wait for the rest. */
  const takeRepeat = useCallback(
    (final: string, immediate: boolean, engine: 'live' | 'server') => {
      const have = repeatsRef.current;
      if (have >= repeatTarget) return;
      const text = ((engine === 'live' ? liveBuf.current : '') + ' ' + final).trim();
      const { count, best } = countRepeats(itemRef.current.answer, text, repeatTarget - have);
      if (count > 0) {
        const prev = lastCounted.current;
        if (prev.engine && prev.engine !== engine && Date.now() - prev.at < REPEAT_DUP_MS) {
          // The other engine already counted these words.
          if (engine === 'live') liveBuf.current = '';
          return;
        }
        lastCounted.current = { at: Date.now(), engine };
      }
      if (count > 0 || immediate) {
        if (engine === 'live') liveBuf.current = '';
        setRepeatLog((l) => [...l, { text, score: best, count }]);
        if (count > 0) {
          repeatsRef.current = Math.min(repeatTarget, have + count);
          setRepeats(repeatsRef.current);
          // Credit the time since the previous repeat (capped: thinking pauses are not speaking).
          const now = performance.now();
          const since = repeatMark.current ? (now - repeatMark.current) / 1000 : 0;
          practiceSec.current += Math.min(REPEAT_MAX_SEC * count, Math.max(0, since));
          practiceWords.current += count * itemRef.current.answer.trim().split(/\s+/).filter(Boolean).length;
          repeatMark.current = now;
        }
      } else if (engine === 'live') liveBuf.current = text; // partial (Chrome splits one sentence into pieces): keep collecting
    },
    [repeatTarget],
  );

  /** Report the repeat phase's speaking to the server once, when the screen is left. */
  const flushPractice = useCallback(() => {
    const sec = Math.round(practiceSec.current * 10) / 10;
    const words = practiceWords.current;
    practiceSec.current = 0;
    practiceWords.current = 0;
    repeatMark.current = 0;
    if ((sec > 0 || words > 0) && onPractice) onPractice({ sec, words });
  }, [onPractice]);

  /** "Retry": wipe what was heard so far (and the clip Whisper is recording) and listen afresh. */
  const resetAnswer = useCallback(() => {
    const p = phaseRef.current;
    if (p === 'cue' || p === 'speaking') {
      heardRef.current = '';
      liveHeard.current = '';
      setHeard('');
      clearTimer(finishTimer);
      clearTimer(liveWait);
      recognizer.discardClip();
      setMic('idle');
    } else if (p === 'result') {
      flushPractice(); // what was already repeated still counts as speaking
      liveBuf.current = '';
      setRepeatLive('');
      setRepeatLog([]);
      repeatsRef.current = 0;
      setRepeats(0);
    } else return;
    flash(t('instant.retry.ok'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer, t, flushPractice]);

  /** Score what was heard (or a timeout), save it, and read the model answer once. */
  const finalize = useCallback(
    async (text: string, isTimeout: boolean) => {
      if (phaseRef.current !== 'cue' && phaseRef.current !== 'speaking') return;
      clearTimers();
      setMic('idle');
      const cur = itemRef.current;
      const lat = speechAt.current ? (speechAt.current - t0.current) / 1000 : limitSec;
      // Speaking time of the answer: from speech start to now (silence tail included, bounded by the clock).
      const spoken = speechAt.current ? Math.max(0, (performance.now() - speechAt.current) / 1000) : 0;
      const r = scoreAnswer(cur, text);
      const passed = !isTimeout && r.passed;
      setResult(r);
      setLatency(Math.round(lat * 10) / 10);
      setTimedOut(isTimeout);
      setHeard(text);
      setRepeatLog([]);
      repeatsRef.current = 0;
      setRepeats(0);
      setPhaseBoth('result');
      let mastered = cur.masteredCount;
      try {
        const res = await onAttempt({ itemId: cur.id, score: isTimeout ? 0 : r.score, latencySec: Math.round(lat * 100) / 100, heard: text, passed, timedOut: isTimeout, durationSec: Math.round(spoken * 10) / 10 });
        mastered = res.item.masteredCount;
        if (res.bonusXp) setXp((x) => x + res.bonusXp);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      const entry: RoundEntry = { item: cur, score: isTimeout ? 0 : r.score, latencySec: lat, passed, timedOut: isTimeout, masteredCount: mastered };
      logRef.current = [...logRef.current, entry];
      setLog(logRef.current);
      void playAnswer(cur.answer);
    },
    [limitSec, onAttempt, playAnswer],
  );

  /** Start (or resume) the clock with `sec` seconds left. */
  const armClock = useCallback(
    (sec: number) => {
      clearTimer(limitTimer);
      clearTimer(tick, true);
      deadline.current = performance.now() + sec * 1000;
      setRemaining(sec);
      tick.current = window.setInterval(() => setRemaining(Math.max(0, (deadline.current - performance.now()) / 1000)), 100);
      limitTimer.current = window.setTimeout(() => void finalize(heardRef.current, true), sec * 1000);
    },
    [finalize],
  );

  /** A "speech start" that produced no words was noise: give the clock back. */
  const revertToCue = useCallback(() => {
    if (phaseRef.current !== 'speaking') return;
    if (heardRef.current.trim() || liveHeard.current.trim()) {
      // Something was heard before this empty clip: judge it instead of pretending it was noise.
      void finalize(bestHeard(), false);
      return;
    }
    clearTimer(noiseTimer);
    clearTimer(finishTimer);
    speechAt.current = 0;
    heardRef.current = '';
    setHeard('');
    setMic('idle');
    setPhaseBoth('cue');
    armClock(Math.max(NOISE_GRACE_SEC, (deadline.current - performance.now()) / 1000));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armClock, finalize]);

  /** Show the current cue and start the clock. */
  const showCue = useCallback(() => {
    clearTimers();
    heardRef.current = '';
    speechAt.current = 0;
    setHeard('');
    setResult(null);
    setTimedOut(false);
    setError(null);
    setNote(null);
    setMic('idle');
    setPhaseBoth('cue');
    t0.current = performance.now();
    cueAt.current = Date.now();
    armClock(limitSec);
    liveBuf.current = '';
    liveHeard.current = '';
    lastCounted.current = { at: 0, engine: '' };
    serverState.current = 'idle';
    setRepeatLive('');
    recognizer.setMuted(false);
    recognizer.start();
    // PC: Chrome's recognition runs beside Whisper so the words show while the learner is still talking.
    // Whisper still scores the answer; the live text only steps in if Whisper hears nothing.
    if (liveRec) {
      liveRec.setKeepAlive(true);
      liveRec.start();
    }
  }, [armClock, limitSec, recognizer, liveRec]);

  const nextRef = useRef<() => void>(() => {});
  const next = useCallback(() => {
    if (phaseRef.current !== 'result') return;
    flushPractice();
    synth.cancel();
    // Whatever is being said right now belongs to this screen, not the next cue.
    recognizer.discardClip();
    liveRec?.stop();
    clearTimer(liveTimer);
    if (idx + 1 >= items.length) {
      clearTimers();
      recognizer.setKeepAlive(false);
      liveRec?.release();
      recognizer.release();
      setPhaseBoth('done');
      return;
    }
    const n = idx + 1;
    itemRef.current = items[n];
    setIdx(n);
    showCue();
  }, [idx, items, recognizer, liveRec, showCue, synth, flushPractice]);

  nextRef.current = next;

  const skip = () => {
    if (phaseRef.current === 'cue' || phaseRef.current === 'speaking') void finalize(heardRef.current, true);
  };

  // Mount: wire the recognizer, start the first cue. Unmount: stop everything.
  useEffect(() => {
    recognizer.setKeepAlive(true);
    recognizer.onStateChange((on) => reportMic('server', on));
    recognizer.onError((code) => {
      if (code !== 'not-allowed') return setError(code);
      const detail = recognizer instanceof ServerRecognizer ? recognizer.lastMicError : null;
      setError([t('talk.mic.denied'), isIOS() ? t('instant.mic.ios') : '', detail ? `(${detail})` : ''].filter(Boolean).join(' '));
    });
    recognizer.onLevel?.((v) => setLevel(v));
    // The server VAD needs ~300 ms of sound before it calls speech; don't bill that to the learner.
    const vadLead = server ? 300 : 0;
    const markSpeechStart = () => {
      speechAt.current = Math.max(t0.current, performance.now() - vadLead);
      clearTimer(limitTimer);
      clearTimer(tick, true);
      setPhaseBoth('speaking');
    };
    recognizer.onSpeechStart(() => {
      if (server) serverState.current = 'speaking';
      if (phaseRef.current === 'cue') {
        markSpeechStart();
        // No words within this long -> it was noise (the browser engine answers fast; Whisper has to upload first).
        clearTimer(noiseTimer);
        noiseTimer.current = window.setTimeout(revertToCue, server ? 12_000 : 4_000);
      } else if (phaseRef.current === 'speaking' && server) {
        // More speech after a clip already came back ("I … was a control panel"): its words decide, not the timer.
        clearTimer(finishTimer);
      }
      if (phaseRef.current !== 'done') setMic('speaking');
    });
    recognizer.onSpeechEnd(() => {
      if (server) serverState.current = 'transcribing';
      if (phaseRef.current === 'done') return;
      setMic(server ? 'transcribing' : 'idle');
      // Browser engine: a speech end with no words shortly after is noise. (The server engine
      // tells us through onClip below; its timer set at speech start is only a backstop.)
      if (phaseRef.current === 'speaking' && !server && noiseTimer.current === null) noiseTimer.current = window.setTimeout(revertToCue, 1_500);
    });
    if (recognizer instanceof ServerRecognizer) {
      // Every clip reports back, even when Whisper heard nothing: that is how a noise burst is told apart from speech.
      recognizer.onClip = (_blob, text) => {
        serverState.current = 'idle';
        if (text.trim()) return;
        if (phaseRef.current === 'speaking') {
          // Whisper heard nothing in this clip. Words from an earlier clip (or Chrome) are the answer; otherwise it was noise.
          if (heardRef.current.trim()) armFinish(600);
          else if (liveHeard.current.split(/\s+/).filter(Boolean).length >= 2) void finalize(liveHeard.current, false);
          else revertToCue();
        } else if (phaseRef.current === 'result') setMic('idle');
      };
    }
    /** Judge after `wait` ms — unless Whisper is in the middle of a clip, whose words will re-arm this. */
    const armFinish = (wait: number) => {
      clearTimer(finishTimer);
      if (server && serverState.current !== 'idle') return;
      finishTimer.current = window.setTimeout(() => void finalize(bestHeard(), false), wait);
    };
    recognizer.onResult(({ final, interim, clipStartedAt }) => {
      const p = phaseRef.current;
      if (clipStartedAt && clipStartedAt < cueAt.current) return; // from the previous screen
      if (final || interim) setMic(final ? 'idle' : 'speaking');
      if (p === 'cue' || p === 'speaking') {
        if (!speechAt.current && (final || interim)) markSpeechStart();
        clearTimer(noiseTimer);
        if (final && isNextCommand(final, itemRef.current.answer)) {
          clearTimer(finishTimer);
          void finalize('', true); // said "skip": counts as a pass on this one
          return;
        }
        if (final && isRetryCommand(final, itemRef.current.answer)) return resetAnswer();
        if (final) {
          heardRef.current = (heardRef.current + ' ' + final).trim();
          setHeard(heardRef.current);
          clearTimer(liveWait);
          // Server clips already end at silence: a passing answer is judged at once, anything else gets a
          // moment for a continuation (a hesitant learner pauses mid-sentence). The browser engine needs a settle time.
          const wait = server ? (scoreAnswer(itemRef.current, bestHeard()).passed ? 250 : CONTINUE_WAIT_MS) : Math.max(900, settings.silenceSec * 1000);
          armFinish(wait);
        } else if (interim) {
          setHeard((heardRef.current + ' ' + interim).trim());
          clearTimer(finishTimer);
        }
      } else if (p === 'result') {
        if (playingRef.current) return; // our own playback (mic is muted, but be safe)
        if (interim) setRepeatLive(interim);
        if (!final) return;
        setRepeatLive('');
        if (isNextCommand(final, itemRef.current.answer)) return nextRef.current(); // "next question" -> move on
        if (isRetryCommand(final, itemRef.current.answer)) return resetAnswer();
        takeRepeat(final, true, 'server'); // Whisper gives whole clips: judge each one at once
      }
    });
    // Live engine for the repeat phase (PC): words appear as they are spoken; a repeat counts when complete.
    liveRec?.onResult(({ final, interim }) => {
      const p = phaseRef.current;
      if (final && isNextCommand(final, itemRef.current.answer)) {
        // "next question" / "skip": move on, whatever phase we are in.
        if (p === 'result') nextRef.current();
        else if (p === 'cue' || p === 'speaking') void finalize('', true);
        return;
      }
      if (p === 'cue' || p === 'speaking') {
        if (final && isRetryCommand(final, itemRef.current.answer)) return resetAnswer();
        // Live words under the cue. The clock stops at the first word Chrome hears (earlier than Whisper's VAD).
        if (!speechAt.current && (final || interim)) markSpeechStart();
        if (final) {
          liveHeard.current = (liveHeard.current + ' ' + final).trim();
          setHeard(liveHeard.current);
          setMic('transcribing');
          clearTimer(liveWait);
          // Chrome already has the sentence. If it passes, don't make the learner wait for Whisper;
          // if not, give Whisper a bounded chance to hear it better, then judge on what Chrome heard.
          if (scoreAnswer(itemRef.current, liveHeard.current).passed) void finalize(liveHeard.current, false);
          else {
            // Chrome often ends a "sentence" at a pause ("I" … "was a control panel"): while Whisper is still
            // hearing or transcribing, its words are coming — keep waiting (bounded), then judge on the best text.
            const since = Date.now();
            const judge = () => {
              const ph = phaseRef.current;
              if (ph !== 'cue' && ph !== 'speaking') return;
              if (serverState.current !== 'idle' && Date.now() - since < LIVE_WAIT_MAX_MS) {
                liveWait.current = window.setTimeout(judge, 400);
                return;
              }
              void finalize(bestHeard(), false);
            };
            liveWait.current = window.setTimeout(judge, LIVE_WAIT_MS);
          }
        } else if (interim) {
          setHeard((liveHeard.current + ' ' + interim).trim());
          setMic('speaking');
        }
        return;
      }
      if (p !== 'result' || playingRef.current) return;
      if (final && isRetryCommand(final, itemRef.current.answer)) return resetAnswer();
      if (interim) {
        setRepeatLive((liveBuf.current + ' ' + interim).trim());
        setMic('speaking');
      }
      if (final) {
        setRepeatLive('');
        setMic('idle');
        takeRepeat(final, false, 'live');
        clearTimer(liveTimer);
        // Nothing more for a while: whatever is left in the buffer was a miss. Log it so the learner sees why.
        liveTimer.current = window.setTimeout(() => {
          if (liveBuf.current) takeRepeat('', true, 'live');
        }, 1_500);
      }
    });
    liveRec?.onSpeechStart(() => {
      if (phaseRef.current === 'result' && !playingRef.current) setMic('speaking');
    });
    liveRec?.onSpeechEnd(() => {
      if (phaseRef.current === 'result') setMic('idle');
    });
    liveRec?.onStateChange((on) => {
      reportMic('live', on);
    });
    itemRef.current = items[0];
    showCue();
    return () => {
      clearTimers();
      clearTimer(liveTimer);
      clearTimer(noteTimer);
      clearTimer(micOffTimer);
      liveRec?.release();
      recognizer.setKeepAlive(false);
      recognizer.release();
      synth.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer, liveRec]);

  // Enough clean repeats -> move on by itself.
  useEffect(() => {
    if (repeats < repeatTarget || phase !== 'result') return;
    const id = window.setTimeout(next, 900);
    return () => window.clearTimeout(id);
  }, [repeats, phase, next]);

  // Keyboard: Space / Enter = next, Esc = skip.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key === ' ' || e.key === 'Enter') && phaseRef.current === 'result') {
        e.preventDefault();
        next();
      } else if (e.key === 'Escape') skip();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next]);

  // ---- Summary -----------------------------------------------------------------------------
  if (phase === 'done') {
    const passed = log.filter((e) => e.passed);
    const avgLat = passed.length ? passed.reduce((a, e) => a + e.latencySec, 0) / passed.length : 0;
    const fast = passed.filter((e) => e.latencySec <= spec.fastSec).length;
    return (
      <div className="flex flex-col gap-5">
        <div className="card p-6 text-center">
          <div className="text-xs uppercase tracking-wide text-ink-3">{t('instant.summary')}</div>
          <div className="mt-2 grid grid-cols-3 gap-4">
            <div>
              <div className="font-display text-3xl font-semibold tabular-nums text-lime">
                {passed.length}
                <span className="text-base text-ink-3">/{log.length}</span>
              </div>
              <div className="text-xs text-ink-2">{t('instant.summary.passed')}</div>
            </div>
            <div>
              <div className="font-display text-3xl font-semibold tabular-nums">{passed.length ? `${avgLat.toFixed(1)}s` : '—'}</div>
              <div className="text-xs text-ink-2">{t('instant.summary.latency')}</div>
            </div>
            <div>
              <div className="font-display text-3xl font-semibold tabular-nums text-accent">{fast}</div>
              <div className="text-xs text-ink-2">{t('instant.summary.fast', { sec: spec.fastSec })}</div>
            </div>
          </div>
          {xp > 0 && <div className="mt-3 text-sm text-warn">+{xp} XP</div>}
        </div>
        <ul className="card divide-y divide-line/70 p-0">
          {log.map((e, i) => (
            <li key={i} className="flex items-start gap-3 px-4 py-2.5 text-sm">
              <span className={cx('mt-0.5 shrink-0', e.passed ? 'text-lime' : 'text-danger')}>{e.passed ? <Check size={16} /> : <X size={16} />}</span>
              <span className="flex-1">
                <span className="block text-ink-2">
                  {e.item.cue}
                  {e.item.transform ? ` → ${e.item.transform}` : ''}
                </span>
                <span className="block">{e.item.answer}</span>
              </span>
              <span className="shrink-0 text-right text-xs tabular-nums text-ink-3">
                {e.timedOut ? t('instant.timeout') : `${e.score}% · ${e.latencySec.toFixed(1)}s`}
                {e.masteredCount >= INSTANT_MASTER_COUNT && <span className="ml-1 text-lime">★</span>}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex justify-center">
          <Button onClick={onExit}>{t('instant.backToLevels')}</Button>
        </div>
      </div>
    );
  }

  // ---- Drill --------------------------------------------------------------------------------
  const pct = Math.max(0, Math.min(100, (remaining / limitSec) * 100));
  const words = result ? result.ref.split(/\s+/).filter(Boolean) : [];
  const showModel = phase === 'result';

  const micLine = (
    <span className="flex items-center gap-2 text-sm">
      {mic === 'speaking' && (
        <span className="pulse-ring relative flex items-center gap-1.5 rounded-full px-3 py-1 text-accent">
          <Mic size={14} /> {t('instant.speaking')}
        </span>
      )}
      {mic === 'transcribing' && <span className="animate-pulse text-ink-2">{t('instant.transcribing')}</span>}
      {mic === 'idle' && phase === 'result' && <span className="text-ink-3">{listening ? t('instant.repeat.ready') : t('instant.repeat.micOff')}</span>}
      {mic === 'idle' && phase === 'cue' && (
        <span className="flex items-center gap-1.5 tabular-nums text-ink-2">
          <Clock size={14} /> {remaining.toFixed(1)}s
        </span>
      )}
      <LevelBar level={level} active={listening && !playing} />
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-xs text-ink-3">
        <span className="tabular-nums">
          {idx + 1} / {items.length} · Lv.{spec.level}
        </span>
        <span className={cx('flex items-center gap-1', listening ? 'text-accent' : '')}>
          <Mic size={12} /> {listening ? t('instant.micOn') : t('instant.micOff')}
        </span>
      </div>

      {/* Time bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
        <div
          className={cx('h-full transition-[width] duration-100', phase === 'cue' ? (pct < 35 ? 'bg-danger' : 'bg-accent') : 'bg-lime')}
          style={{ width: phase === 'cue' ? `${pct}%` : '100%' }}
        />
      </div>

      {/* Cue */}
      <div className="card px-6 py-8 text-center">
        <div className="text-[11px] uppercase tracking-wide text-ink-3">{t(`instant.cue.${item.cueKind}`)}</div>
        {patternsOfTopic(item.topic).length > 0 && (
          <div className="mt-1 text-sm text-accent">
            {t('instant.pattern.frame')}: {patternsOfTopic(item.topic).map((p) => p.frame).join('  +  ')}
          </div>
        )}
        <p className="mt-2 font-display text-2xl font-medium leading-snug">{item.cue}</p>
        {item.transform && <p className="mt-2 text-lg text-accent">→ {item.transform}</p>}
        {!showModel && <div className="mt-4 flex items-center justify-center">{micLine}</div>}
        {/* What the mic heard, as it comes in (the browser engine shows words live; Whisper after each pause). */}
        {heard && !showModel && <p className="mt-3 text-lg text-ink" aria-live="polite">{heard}</p>}
        {note && <p className="mt-2 text-sm text-accent">{note}</p>}
      </div>

      {/* Model answer + score */}
      {showModel && result && (
        <div className="card flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <span className={cx('font-display text-2xl font-semibold tabular-nums', timedOut ? 'text-danger' : result.passed ? 'text-lime' : 'text-warn')}>
              {timedOut ? t('instant.timeout') : `${result.score}%`}
            </span>
            <span className="flex items-center gap-1 text-sm tabular-nums text-ink-2" title={t('instant.latency.help')}>
              <Clock size={14} /> {timedOut ? '—' : `${latency.toFixed(1)}s`}
              {!timedOut && latency <= spec.fastSec && result.passed && <span className="ml-1 text-xs text-accent">{t('instant.fast')}</span>}
            </span>
          </div>
          {result.ref !== item.answer && <p className="-mb-2 text-[11px] uppercase tracking-wide text-ink-3">{t('instant.scoredAgainst')}</p>}
          <p className="transcript-text font-medium leading-relaxed">
            {words.map((w, i) => {
              const mark = result.align.words[i]?.mark;
              return (
                <span key={i} className={cx('rounded px-0.5', mark === 'match' && 'text-lime', mark === 'near' && 'text-warn', mark === 'missing' && 'text-ink-3')}>
                  {w}{' '}
                </span>
              );
            })}
          </p>
          {result.ref !== item.answer && (
            <p className="text-xs text-ink-3">
              {t('instant.model')}: {item.answer}
            </p>
          )}
          {heard && !timedOut && (
            <p className="text-sm text-ink-2">
              <span className="text-ink-3">{t('instant.youSaid')}:</span> {heard}
            </p>
          )}
          {item.keywords.length > 0 && (
            <p className="flex flex-wrap gap-1.5 text-xs">
              {item.keywords.map((k) => (
                <span key={k} className={cx('rounded-md px-1.5 py-0.5', result.keywordHits.includes(k) ? 'bg-lime/15 text-lime' : 'bg-surface-2 text-ink-3 line-through')}>
                  {k}
                </span>
              ))}
            </p>
          )}
          {!result.passed && item.hint && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-2">{item.hint}</p>}
          {item.alternatives.length > 0 && (
            <details className="text-xs text-ink-3">
              <summary className="cursor-pointer">{t('instant.alternatives')}</summary>
              <ul className="mt-1 list-disc pl-4">
                {item.alternatives.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </details>
          )}

          {/* Repeat x3: what the mic hears is listed with its match. */}
          <div className="flex flex-col gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-ink-2">{t('instant.repeat', { n: repeatTarget })}</span>
              <span className="flex items-center gap-1.5">
                {Array.from({ length: repeatTarget }).map((_, i) => (
                  <span key={i} className={cx('h-2.5 w-2.5 rounded-full', i < repeats ? 'bg-lime' : 'bg-surface-2')} />
                ))}
              </span>
            </div>
            <div className="flex min-h-[20px] items-center justify-between gap-2 text-xs text-ink-3">
              {playing ? <span>{t('instant.playing')}</span> : micLine}
            </div>
            {repeatLive && <p className="text-base text-accent" aria-live="polite">{repeatLive}</p>}
            {repeatLog.length >= 2 && repeats < repeatTarget && <p className="text-xs text-ink-3">{t('instant.voiceNext')}</p>}
            {repeatLog.length > 0 && (
              <ul className="flex flex-col gap-1 text-sm">
                {repeatLog.map((r, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className={cx('mt-0.5 shrink-0', r.count > 0 ? 'text-lime' : 'text-warn')}>{r.count > 0 ? <Check size={14} /> : <X size={14} />}</span>
                    <span className="flex-1 text-ink">{r.text}</span>
                    <span className="shrink-0 tabular-nums text-ink-3">{r.score}%</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" onClick={() => void playAnswer(item.answer)} disabled={playing}>
              <Volume2 size={16} /> {t('instant.listen')}
            </Button>
            <Button onClick={next}>
              {idx + 1 >= items.length ? t('instant.finish') : t('instant.next')} <ArrowRight size={16} />
            </Button>
          </div>
        </div>
      )}

      {error && <p className="text-center text-sm text-danger">{error}</p>}

      <div className="flex items-center justify-between text-xs text-ink-3">
        <button onClick={onExit} className="hover:text-ink">
          {t('instant.quit')}
        </button>
        {phase !== 'result' && (
          <button onClick={skip} className="flex items-center gap-1 hover:text-ink">
            <SkipForward size={12} /> {t('instant.skip')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Same rule as the Talk page: the server engine when chosen, or when the browser has no recognition (iPhone Chrome). */
export function useDrillEngine(): 'server' | 'browser' {
  const { settings } = useSettings();
  const { stt } = useServerStt();
  const browserStt = typeof window !== 'undefined' && Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition);
  return settings.sttEngine === 'server' || (!browserStt && stt) ? 'server' : 'browser';
}

/** Tiny mic meter: fills past the midpoint when the sound is loud enough to count as speech. */
function LevelBar({ level, active }: { level: number; active: boolean }) {
  return (
    <span className="inline-flex h-1.5 w-16 items-stretch overflow-hidden rounded-full bg-surface-2" aria-hidden>
      <span className={cx('rounded-full transition-[width] duration-75', level >= 0.5 ? 'bg-accent' : 'bg-ink-3/60')} style={{ width: active ? `${Math.round(level * 100)}%` : 0 }} />
    </span>
  );
}
