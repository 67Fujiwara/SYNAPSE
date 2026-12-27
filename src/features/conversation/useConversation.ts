import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, Immersion, Mode, Session, SessionPayload, SttEngine, TtsEngine, Turn, MicSensitivity } from '@shared/types';
import { api, streamChat } from '@/lib/api/client';
import type { Recognizer } from '@/lib/speech/types';
import { WebSpeechRecognizer } from '@/lib/speech/recognition';
import { ServerRecognizer, VAD_PRESETS } from '@/lib/speech/server-recognizer';
import { makeSynthesizer } from '@/lib/speech/factory';
import { SentenceChunker } from '@/lib/speech/sentences';
import { computeMetrics, computeXp } from '@/lib/metrics';
import { uuid } from '@/lib/util';
import { isNextCommand, isRetryCommand } from '@/lib/instant/commands';

/**
 * idle      session not started
 * ready     session live, mic off, waiting for a tap (push-to-talk only)
 * listening mic on
 * thinking  waiting for the first token
 * speaking  TTS playing
 * ended     session finished
 */
export type Phase = 'idle' | 'ready' | 'listening' | 'thinking' | 'speaking' | 'ended';

export interface DisplayTurn {
  id: string;
  role: 'user' | 'ai';
  text: string;
  startedAt: string;
  endedAt: string;
  streaming?: boolean;
  /** Japanese subtitle (immersion Medium/Low). Fetched after the line is complete. */
  ja?: string;
  /** Medium: the learner tapped to reveal the subtitle. */
  jaShown?: boolean;
}

export interface ConversationConfig {
  mode: Mode;
  immersion: Immersion;
  scenario?: string;
  model: string;
  voice: string;
  rate: number;
  silenceSec: number;
  manualSend: boolean;
  /** Resolved mic mode ('auto' already turned into one of these by the caller). */
  micMode: 'continuous' | 'push';
  micSensitivity: MicSensitivity;
  /** Server engine: preview transcripts while still speaking (live words on phones). */
  liveWords: boolean;
  engine: SttEngine;
  /** Upload each of the learner's clips to R2 (server engine only). */
  saveRecordings: boolean;
  ttsEngine: TtsEngine;
  serverVoice: string;
}

export interface ConversationState {
  phase: Phase;
  turns: DisplayTurn[];
  interim: string;
  /** User text accumulated but not yet sent (final recognition results). */
  draft: string;
  error: string | null;
  /** Set when noise kept the conversation going by itself: the session fell back to tap-to-talk. */
  forcedPush: boolean;
  /** Short confirmation of a voice command ("OK, that one is undone"). */
  note: string | null;
  listening: boolean;
  /** Server engine: clip uploaded, waiting for the transcript. */
  transcribing: boolean;
  /** The learner's voice is being detected right now (recording in progress). */
  userSpeaking: boolean;
  startedAt: string | null;
  speakingSec: number;
  words: number;
  /** Server engine: the last clip that was transcribed and what came back (debug playback). */
  lastClip: { url: string; text: string } | null;
}

const STUCK_RE = /^(\s*(um+|uh+|er+|hmm+|ah+|eh+|えーと|あの|その)[,.\s]*)+$/i;

const NOISE_STREAK = 3;
const CONV = { conversation: true } as const;
/** Note keys shown by the page (translated there). */
export const NOTE_UNDO = 'undo';
export const NOTE_RETRY = 'retry';
export const NOTE_SKIP = 'skip';
/** Hidden user message that asks for a different question when the learner says "next question". */
const SKIP_DIRECTIVE = "[The learner asked to skip this question. Don't answer it or comment on skipping; ask a different, unrelated question in one or two sentences.]";

const INITIAL: ConversationState = {
  phase: 'idle',
  forcedPush: false,
  note: null,
  turns: [],
  interim: '',
  draft: '',
  error: null,
  listening: false,
  transcribing: false,
  userSpeaking: false,
  startedAt: null,
  speakingSec: 0,
  words: 0,
  lastClip: null,
};

/**
 * Half-duplex voice conversation:
 *  user speaks -> (silence or tap) -> send -> AI streams -> TTS per sentence (mic off)
 *  -> last sentence done -> mic on again (continuous) or wait for a tap (push).
 */
export function useConversation(cfg: ConversationConfig) {
  const [state, setState] = useState<ConversationState>(INITIAL);

  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const recognizer: Recognizer = useMemo(
    () => (cfg.engine === 'server' ? new ServerRecognizer(cfg.silenceSec * 1000) : new WebSpeechRecognizer('en-US')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg.engine],
  );
  useEffect(() => {
    if (recognizer instanceof ServerRecognizer) recognizer.setSilence(cfg.silenceSec * 1000);
  }, [recognizer, cfg.silenceSec]);
  useEffect(() => {
    recognizer.setVad?.(VAD_PRESETS[cfg.micSensitivity]);
  }, [recognizer, cfg.micSensitivity]);
  useEffect(() => {
    recognizer.setInterim?.(cfg.liveWords);
  }, [recognizer, cfg.liveWords]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const synth = useMemo(() => makeSynthesizer(cfg.ttsEngine, cfg.serverVoice), [cfg.ttsEngine]);

  const history = useRef<ChatMessage[]>([]);
  const turnsRef = useRef<DisplayTurn[]>([]);
  const draftRef = useRef('');
  const draftStart = useRef<string | null>(null);
  const silenceTimer = useRef<number | null>(null);
  const speechStartAt = useRef<number | null>(null);
  const speakingMs = useRef(0);
  const lastAiEnd = useRef<number | null>(null);
  const latencies = useRef<number[]>([]);
  const abort = useRef<AbortController | null>(null);
  const phaseRef = useRef<Phase>('idle');
  const sessionId = useRef(uuid());
  const sessionStart = useRef<string | null>(null);
  const ttsGeneration = useRef(0);
  const jpHints = useRef(0);
  const pendingClip = useRef<{ blob: Blob; sec: number } | null>(null);
  /** Consecutive user turns that look like noise (one or two words). */
  const weakStreak = useRef(0);
  const forcedPush = useRef(false);
  const micMode = () => (forcedPush.current ? 'push' : cfgRef.current.micMode);
  const noteTimer = useRef<number | null>(null);
  const flash = (note: string) => {
    setState((s) => ({ ...s, note }));
    if (noteTimer.current) window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setState((s) => ({ ...s, note: null })), 2500);
  };
  /** "retry" with nothing pending: drop the last exchange (the learner's turn and the reply) so it can be said again. */
  const undoLast = () => {
    const turns = turnsRef.current;
    let i = turns.length - 1;
    while (i >= 0 && turns[i].role !== 'user') i--;
    if (i < 0) return false;
    const removed = turns.splice(i);
    turnsRef.current = turns;
    const h = history.current;
    let j = h.length - 1;
    while (j >= 0 && h[j].role !== 'user') j--;
    if (j >= 0) history.current = h.slice(0, j);
    const words = removed.filter((t) => t.role === 'user').reduce((a, t) => a + t.text.split(/\s+/).filter(Boolean).length, 0);
    lastAiEnd.current = null;
    setState((s) => ({ ...s, turns: [...turnsRef.current], words: Math.max(0, s.words - words) }));
    return true;
  };

  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setState((s) => ({ ...s, phase: p }));
  };
  const phase = () => phaseRef.current as Phase;
  const pushTurns = () => setState((s) => ({ ...s, turns: [...turnsRef.current] }));

  /** Immersion Medium/Low: attach a Japanese subtitle once the AI line is final. Never blocks TTS. */
  const subtitle = (turn: DisplayTurn) => {
    if (cfgRef.current.immersion === 'high' || !turn.text.trim()) return;
    void api
      .translate(turn.text)
      .then(({ ja }) => {
        if (!ja) return;
        turn.ja = ja;
        if (cfgRef.current.immersion === 'low') turn.jaShown = true;
        pushTurns();
      })
      .catch(() => {
        /* subtitles are best-effort */
      });
  };

  const clearSilence = () => {
    if (silenceTimer.current !== null) {
      window.clearTimeout(silenceTimer.current);
      silenceTimer.current = null;
    }
  };

  /** Mic back on (continuous) or wait for a tap (push). */
  const resumeListening = () => {
    if (micMode() === 'push') {
      recognizer.stop();
      setPhase('ready');
      return;
    }
    setPhase('listening');
    recognizer.setKeepAlive(true);
    recognizer.start();
  };

  const armSilence = () => {
    clearSilence();
    if (cfgRef.current.manualSend) return;
    silenceTimer.current = window.setTimeout(() => void send(), cfgRef.current.silenceSec * 1000);
  };

  // ---- send the user's draft to the AI -------------------------------------
  const sendText = useCallback(async (raw: string, hidden = false) => {
    clearSilence();
    const text = raw.trim();
    if (!text || phase() !== 'listening') return;
    draftRef.current = '';
    const startedAt = draftStart.current ?? new Date().toISOString();
    draftStart.current = null;
    const endedAt = new Date().toISOString();
    // A fresh turn clears the previous one's error (a failed reply, a recognition hiccup).
    setState((s) => ({ ...s, draft: '', interim: '', transcribing: false, error: null }));

    if (!hidden) {
      // Voice commands are not turns.
      if (isRetryCommand(text, '', CONV)) {
        pendingClip.current = null;
        flash(undoLast() ? NOTE_UNDO : NOTE_RETRY);
        return;
      }
      if (isNextCommand(text, '', CONV)) {
        pendingClip.current = null;
        flash(NOTE_SKIP);
        return sendText(SKIP_DIRECTIVE, true);
      }
    }

    if (!hidden) {
      const userTurn: DisplayTurn = { id: uuid(), role: 'user', text, startedAt, endedAt };
      turnsRef.current.push(userTurn);
      pushTurns();
      const clip = pendingClip.current;
      pendingClip.current = null;
      if (clip && cfgRef.current.saveRecordings) {
        const sec = Math.max(0, (Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
        void api.uploadRecording(clip.blob, userTurn.id, sessionId.current, Math.round(sec * 10) / 10).catch(() => {});
      }
      const n = text.split(/\s+/).filter(Boolean).length;
      setState((s) => ({ ...s, words: s.words + n }));
      // Noise safety net: an always-on mic that keeps "hearing" one or two words is picking up the street,
      // not the learner. After three in a row, stop listening by itself and wait for a tap.
      weakStreak.current = n <= 2 ? weakStreak.current + 1 : 0;
      if (weakStreak.current >= NOISE_STREAK && micMode() === 'continuous') {
        forcedPush.current = true;
        setState((s) => ({ ...s, forcedPush: true }));
      }

      // Learner is stuck on fillers: nudge locally, no round-trip.
      if (STUCK_RE.test(text)) {
        await speakAi("Keep going — you can say it simply. What's the main thing?");
        return;
      }
    }
    history.current.push({ role: 'user', content: text });

    recognizer.stop(); // half-duplex: mic off while AI talks
    setPhase('thinking');
    const aiTurn: DisplayTurn = { id: uuid(), role: 'ai', text: '', startedAt: new Date().toISOString(), endedAt: '', streaming: true };
    turnsRef.current.push(aiTurn);
    pushTurns();

    const chunker = new SentenceChunker();
    const gen = ++ttsGeneration.current;
    const ttsQueue: Promise<void>[] = [];
    const c = cfgRef.current;
    const speakSentence = (s: string) => {
      if (gen !== ttsGeneration.current) return;
      if (phase() === 'thinking') setPhase('speaking');
      ttsQueue.push(synth.speak(s, { rate: c.rate, voice: c.ttsEngine === 'server' ? c.serverVoice : c.voice }));
    };

    abort.current = new AbortController();
    let full = '';
    try {
      await streamChat(
        { mode: c.mode, immersion: c.immersion, scenario: c.scenario, model: c.model, messages: history.current },
        (ev) => {
          if (ev.type === 'text') {
            full += ev.text;
            aiTurn.text = full;
            pushTurns();
            chunker.push(ev.text).forEach(speakSentence);
          } else if (ev.type === 'error') {
            throw new Error(ev.message);
          }
        },
        abort.current.signal,
      );
      chunker.flush().forEach(speakSentence);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      }
    }
    aiTurn.streaming = false;
    aiTurn.endedAt = new Date().toISOString();
    if (full.trim()) {
      history.current.push({ role: 'assistant', content: full.trim() });
      subtitle(aiTurn);
      if (recognizer instanceof ServerRecognizer) recognizer.context = full.trim();
    } else turnsRef.current = turnsRef.current.filter((t) => t !== aiTurn);
    pushTurns();

    if (gen === ttsGeneration.current) {
      await Promise.all(ttsQueue);
      const now = phase();
      if (gen === ttsGeneration.current && now !== 'ended' && now !== 'idle') {
        lastAiEnd.current = Date.now();
        resumeListening();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer]);
  /** Send whatever the learner has said so far. */
  const send = useCallback(() => sendText(draftRef.current), [sendText]);

  const speakAi = async (text: string) => {
    recognizer.stop();
    setPhase('speaking');
    const gen = ++ttsGeneration.current;
    const turn: DisplayTurn = { id: uuid(), role: 'ai', text, startedAt: new Date().toISOString(), endedAt: new Date().toISOString() };
    turnsRef.current.push(turn);
    history.current.push({ role: 'assistant', content: text });
    pushTurns();
    subtitle(turn);
    if (recognizer instanceof ServerRecognizer) recognizer.context = text;
    const c0 = cfgRef.current;
    await synth.speak(text, { rate: c0.rate, voice: c0.ttsEngine === 'server' ? c0.serverVoice : c0.voice });
    if (gen === ttsGeneration.current && phase() === 'speaking') {
      lastAiEnd.current = Date.now();
      resumeListening();
    }
  };

  // ---- recognizer wiring ----------------------------------------------------
  useEffect(() => {
    recognizer.onResult(({ final, interim }) => {
      if (phase() !== 'listening') return; // ignore echoes of our own TTS
      if (!final && !interim && cfgRef.current.engine === 'server') {
        // The clip held no speech (or the server dropped it): nothing to send (and no preview to keep showing).
        setState((s) => ({ ...s, interim: '', transcribing: false, userSpeaking: false }));
        if (micMode() === 'push' && !draftRef.current) {
          recognizer.stop();
          setPhase('ready');
        }
        return;
      }
      if (final && draftRef.current && isRetryCommand(final, '', CONV)) {
        // "retry" mid-sentence: drop what was said so far and keep listening.
        clearSilence();
        draftRef.current = '';
        draftStart.current = null;
        setState((s) => ({ ...s, draft: '', interim: '', transcribing: false }));
        flash(NOTE_RETRY);
        return;
      }
      if (final) {
        setState((s) => ({ ...s, transcribing: false }));
        if (!draftRef.current) {
          draftStart.current = new Date().toISOString();
          if (lastAiEnd.current) {
            latencies.current.push((Date.now() - lastAiEnd.current) / 1000);
            lastAiEnd.current = null;
          }
        }
        draftRef.current = (draftRef.current + ' ' + final).trim();
        setState((s) => ({ ...s, draft: draftRef.current, interim: '' }));
        // Server engine delivers one transcript per clip: send it right away.
        if (cfgRef.current.engine === 'server') void send();
        else armSilence();
      } else {
        setState((s) => ({ ...s, interim }));
        if (interim) clearSilence(); // still talking
      }
    });
    recognizer.onSpeechStart(() => {
      setState((s) => ({ ...s, userSpeaking: true }));
      speechStartAt.current = Date.now();
      if (!draftRef.current && lastAiEnd.current) {
        latencies.current.push((Date.now() - lastAiEnd.current) / 1000);
        lastAiEnd.current = null;
      }
    });
    recognizer.onSpeechEnd(() => {
      // Server engine: the clip is now being uploaded and transcribed.
      setState((s) => ({ ...s, userSpeaking: false, transcribing: cfgRef.current.engine === 'server' }));
      if (speechStartAt.current) {
        speakingMs.current += Date.now() - speechStartAt.current;
        speechStartAt.current = null;
        setState((s) => ({ ...s, speakingSec: speakingMs.current / 1000 }));
      }
      if (draftRef.current && cfgRef.current.engine !== 'server') armSilence();
    });
    recognizer.onError((code) => {
      const msg = code === 'not-allowed' || code === 'service-not-allowed' ? 'mic-denied' : code === 'network' ? 'Speech recognition network error' : code;
      setState((s) => ({ ...s, error: msg, transcribing: false, userSpeaking: false }));
      // A failed clip in push mode: go back to waiting for a tap.
      if (micMode() === 'push' && phase() === 'listening') {
        recognizer.stop();
        setPhase('ready');
      }
    });
    recognizer.onStateChange((listening) => setState((s) => ({ ...s, listening })));
    if (recognizer instanceof ServerRecognizer) {
      recognizer.onClip = (blob, text) => {
        pendingClip.current = { blob, sec: speechStartAt.current ? 0 : 0 };
        setState((s) => {
          if (s.lastClip) URL.revokeObjectURL(s.lastClip.url);
          return { ...s, lastClip: { url: URL.createObjectURL(blob), text } };
        });
      };
    }
    return () => {
      recognizer.release();
      synth.cancel();
      if (noteTimer.current) window.clearTimeout(noteTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer, synth]);

  // ---- public actions -------------------------------------------------------

  /** Must be called from the click/tap that starts the session (iOS audio unlock). */
  const unlockAudio = useCallback(() => synth.unlock(), [synth]);

  const start = useCallback(
    async (opening?: string) => {
      sessionId.current = uuid();
      sessionStart.current = new Date().toISOString();
      history.current = [];
      turnsRef.current = [];
      speakingMs.current = 0;
      latencies.current = [];
      jpHints.current = 0;
      setState({ ...INITIAL, phase: 'listening', startedAt: sessionStart.current });
      phaseRef.current = 'listening';
      if (opening) await speakAi(opening);
      else resumeListening();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recognizer],
  );

  /**
   * Push-to-talk button. ready -> start the mic; listening -> send what we have
   * (browser engine) or stop recording and transcribe (server engine).
   */
  const tapMic = useCallback(() => {
    const p = phase();
    if (p === 'ready') {
      setState((s) => ({ ...s, error: null }));
      setPhase('listening');
      recognizer.setKeepAlive(false);
      recognizer.start();
      return;
    }
    if (p !== 'listening') return;
    if (cfgRef.current.engine === 'server') {
      setState((s) => ({ ...s, transcribing: true }));
      recognizer.stop(); // -> onResult -> send()
      return;
    }
    if (draftRef.current.trim()) void send();
    else {
      recognizer.stop();
      setPhase('ready');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer]);

  /** Medium immersion: show/hide the Japanese subtitle of one AI line. Reveals are counted. */
  const toggleJa = useCallback((id: string) => {
    const t = turnsRef.current.find((x) => x.id === id);
    if (!t || !t.ja) return;
    t.jaShown = !t.jaShown;
    if (t.jaShown) jpHints.current += 1;
    pushTurns();
  }, []);

  /** Tap during AI speech: stop TTS, drop the queue, listen again. */
  const interrupt = useCallback(() => {
    const p = phase();
    if (p !== 'speaking' && p !== 'thinking') return;
    ttsGeneration.current += 1;
    synth.cancel();
    abort.current?.abort();
    lastAiEnd.current = Date.now();
    resumeListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer]);

  const end = useCallback((): SessionPayload | null => {
    const p = phase();
    if (p === 'idle' || p === 'ended') return null;
    clearSilence();
    ttsGeneration.current += 1;
    synth.cancel();
    abort.current?.abort();
    recognizer.release();
    if (speechStartAt.current) {
      speakingMs.current += Date.now() - speechStartAt.current;
      speechStartAt.current = null;
    }
    setPhase('ended');

    // Words recognized but not yet sent (the silence timer had not fired) still belong to the session.
    const leftover = draftRef.current.trim();
    if (leftover) {
      turnsRef.current.push({ id: uuid(), role: 'user', text: leftover, startedAt: draftStart.current ?? new Date().toISOString(), endedAt: new Date().toISOString() });
      draftRef.current = '';
      draftStart.current = null;
      setState((s) => ({ ...s, draft: '', interim: '', turns: [...turnsRef.current] }));
    }

    const turns: Turn[] = turnsRef.current
      .filter((t) => t.text.trim())
      .map((t) => ({ id: t.id, sessionId: sessionId.current, role: t.role, text: t.text, startedAt: t.startedAt, endedAt: t.endedAt || t.startedAt }));
    const userTurns = turns.filter((t) => t.role === 'user');
    const measured = speakingMs.current > 0 ? speakingMs.current / 1000 : null;
    const m = computeMetrics(userTurns, measured);
    const lat = latencies.current;
    const session: Session = {
      id: sessionId.current,
      mode: cfgRef.current.mode,
      scenario: cfgRef.current.scenario ?? null,
      startedAt: sessionStart.current ?? new Date().toISOString(),
      endedAt: new Date().toISOString(),
      ...m,
      errorRate: 0,
      avgLatencySec: lat.length ? Math.round((lat.reduce((a, b) => a + b, 0) / lat.length) * 10) / 10 : 0,
      jpHintCount: jpHints.current,
      xp: computeXp(m),
    };
    return { session, turns };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognizer]);

  return {
    state,
    supported: recognizer.supported,
    unlockAudio,
    start,
    send: () => void send(),
    tapMic,
    toggleJa,
    interrupt,
    end,
  };
}
