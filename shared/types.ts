// Types shared between the web app (src/) and the Worker (worker/).
// Dates are ISO-8601 strings in UTC; convert to local time only for display.

export type Mode = 'daily' | 'business' | 'mywork' | 'free';
export type Immersion = 'high' | 'medium' | 'low';
export type UiLang = 'en' | 'ja';
/** How the mic is driven. 'auto' = continuous on desktop, push-to-talk on iOS. */
export type MicMode = 'auto' | 'continuous' | 'push';
/** Where speech is recognized. 'server' records audio and sends it to /api/transcribe. */
export type SttEngine = 'browser' | 'server';
/** Where speech is synthesized. 'server' = Deepgram Aura on Workers AI, played by the browser. */
export type TtsEngine = 'browser' | 'server';
/** How easily the mic decides "this is speech". 'low' is for noisy places (street, train, café). */
export type MicSensitivity = 'high' | 'normal' | 'low';

export interface Turn {
  id: string;
  sessionId: string;
  role: 'user' | 'ai';
  text: string;
  startedAt: string;
  endedAt: string;
}

export interface SessionMetrics {
  speakingSec: number;
  words: number;
  wpm: number;
  fillerRate: number; // fillers per 100 words
  errorRate: number; // review corrections per 100 words (0 until Phase 2)
  uniqueWords: number;
  avgSentLen: number;
  avgLatencySec: number; // AI speech end -> user speech start
  jpHintCount: number;
}

export interface Session extends SessionMetrics {
  id: string;
  mode: Mode;
  scenario?: string | null;
  startedAt: string;
  endedAt: string;
  xp: number;
}

export interface SessionPayload {
  session: Session;
  turns: Turn[];
}

export interface DailyStat {
  date: string; // YYYY-MM-DD (local date of the user when the session ended)
  speakingSec: number;
  words: number;
  sessions: number;
  missionDone: number;
}

export interface StatsResponse {
  today: DailyStat;
  streak: number;
  days: DailyStat[]; // ascending, last N days (zero-filled)
  totals: { sessions: number; speakingSec: number; words: number };
  recent: Session[];
}

export interface Settings {
  uiLang: UiLang;
  immersion: Immersion;
  voice: string; // SpeechSynthesis voice name ('' = auto)
  rate: number; // TTS rate 0.7..1.3
  ttsEngine: TtsEngine;
  serverVoice: string; // Aura speaker id
  silenceSec: number; // auto-send after this much silence
  manualSend: boolean;
  dailyGoalMin: number;
  chatModel: string;
  reviewModel: string;
  saveRecordings: boolean;
  /** Days to keep recordings in R2 before the nightly cleanup deletes them. */
  recordingDays: number;
  micMode: MicMode;
  micSensitivity: MicSensitivity;
  sttEngine: SttEngine;
  /** Show a player for the last clip sent to the server (debugging recognition). */
  debugClips: boolean;
  /** Server engine: show a preview transcript while still speaking (extra Whisper calls). */
  liveWords: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  uiLang: 'en',
  immersion: 'high',
  voice: '',
  rate: 1.0,
  ttsEngine: 'server',
  serverVoice: 'luna',
  silenceSec: 1.2,
  manualSend: false,
  dailyGoalMin: 10,
  chatModel: 'claude-sonnet-5-5',
  reviewModel: 'claude-opus-5-5',
  saveRecordings: false,
  recordingDays: 30,
  micMode: 'auto',
  micSensitivity: 'normal',
  sttEngine: 'server',
  debugClips: false,
  liveWords: true,
};

// ---- /api/chat --------------------------------------------------------------

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  mode: Mode;
  immersion: Immersion;
  scenario?: string; // My Work: generated scenario text
  model?: string;
  messages: ChatMessage[];
}

/** SSE events emitted by /api/chat. `data:` is JSON of one of these. */
export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'done'; stopReason: string | null; model: string }
  | { type: 'error'; message: string };

// ---- Phase 2: review -----------------------------------------------------------

export type CorrectionTag = 'grammar' | 'vocabulary' | 'natural' | 'term';

export interface Correction {
  original: string;
  fixed: string;
  reason: string;
  tag: CorrectionTag;
}

export interface TermNote {
  heard: string;
  standard: string;
  note: string;
}

export interface Review {
  id: string;
  sessionId: string;
  corrections: Correction[];
  betterPhrases: string[];
  wins: string[];
  termNotes: TermNote[];
  createdAt: string;
}

/** Review list entry: the review plus the session it belongs to (for dates/mode). */
export interface ReviewSummary {
  review: Review;
  session: Pick<Session, 'id' | 'mode' | 'endedAt' | 'words' | 'speakingSec'>;
}

// ---- Phase 2: shadowing -----------------------------------------------------------

export type ShadowSource = 'conversation' | 'review' | 'bank' | 'manual';

export interface ShadowItem {
  id: string;
  text: string;
  source: ShadowSource;
  jaText: string | null;
  dueAt: string | null; // null = never attempted (due now)
  intervalDays: number;
  bestScore: number;
  bestWpm: number;
  masteredCount: number; // consecutive Recall-mode passes >= MASTER_SCORE
  attempts: number;
  createdAt: string;
}

export interface ShadowAttempt {
  id: string;
  itemId: string;
  at: string;
  score: number;
  wpm: number;
  speed: number;
  mode: ShadowMode;
  durationSec: number;
}

export type ShadowMode = 'listen' | 'overlap' | 'shadow' | 'recall';

export interface NewShadowItem {
  text: string;
  source: ShadowSource;
  jaText?: string | null;
}

// ---- Phase 2: word popup ---------------------------------------------------------

export interface WordInfo {
  word: string;
  ipa: string;
  pos: string;
  definition: string;
  ja: string;
  example: string;
}

// ---- Phase 3: progress -------------------------------------------------------------

export interface WeekAgg {
  sessions: number;
  speakingSec: number;
  words: number;
  wpm: number; // words-weighted
  errorRate: number;
  fillerRate: number;
  avgLatencySec: number;
  jpHintPer100: number;
  shadowAttempts: number;
  shadowAvgScore: number;
}

export interface ProgressResponse {
  /** Last 365 days, zero-filled, ascending. */
  days: DailyStat[];
  streak: number;
  /** True when today's streak only survives thanks to the weekly freeze. */
  freezeUsed: boolean;
  totals: { sessions: number; speakingSec: number; words: number; xp: number };
  /** Speaking seconds by mode in the last 30 days (shadowing = practice time). */
  modes: Record<Mode | 'shadow', number>;
  /** Most recent sessions, newest first (radar / level). */
  recent: Session[];
  shadow: { attempts: number; avgScore: number; bestWpm: number; durationSec: number; mastered: ShadowItem[] };
  week: { current: WeekAgg; previous: WeekAgg; weekStart: string };
  challenge: { done: number; target: number; mode: Mode };
  /** Phase 4: instant composition drills. */
  instant: InstantStats;
}

export interface RecordingMeta {
  id: string;
  turnId: string;
  sessionId: string;
  durationSec: number;
  contentType: string;
  createdAt: string;
}

export interface ExportBundle {
  version: 1;
  exportedAt: string;
  settings: Settings;
  sessions: SessionPayload[];
  reviews: Review[];
  shadowItems: ShadowItem[];
  shadowAttempts: ShadowAttempt[];
  dailyStats: (DailyStat & { bonusXp: number })[];
  /** Phase 4 (absent in older bundles). */
  instantItems?: InstantItem[];
  instantAttempts?: InstantAttempt[];
}

// ---- Phase 4: instant composition (瞬間英作文) -----------------------------------------

import type { CueKind, InstantLevel } from './instant';
export type { CueKind, InstantLevel } from './instant';

export type InstantSource = 'bank' | 'ai' | 'manual';

export interface InstantItem {
  id: string;
  level: InstantLevel;
  cueKind: CueKind;
  /** Japanese sentence / situation, or the English base sentence for transforms. */
  cue: string;
  /** Transform drills only: the change to make, in Japanese (e.g. 疑問文に). */
  transform: string | null;
  /** Model answer. */
  answer: string;
  /** Other accepted answers (scored against all; best wins). */
  alternatives: string[];
  /** Situation cues: phrases a good answer should contain. */
  keywords: string[];
  /** Short Japanese grammar / phrasing hint shown after a miss. */
  hint: string | null;
  topic: string | null;
  source: InstantSource;
  dueAt: string | null;
  intervalDays: number;
  bestScore: number;
  /** Fastest latency (seconds to the first word) on a pass; null until passed once. */
  bestLatency: number | null;
  masteredCount: number;
  attempts: number;
  createdAt: string;
}

export interface NewInstantItem {
  level: InstantLevel;
  cueKind: CueKind;
  cue: string;
  transform?: string | null;
  answer: string;
  alternatives?: string[];
  keywords?: string[];
  hint?: string | null;
  topic?: string | null;
  source: InstantSource;
}

export interface InstantAttempt {
  id: string;
  itemId: string;
  at: string;
  score: number;
  /** Seconds from cue shown to first word. */
  latencySec: number;
  heard: string;
  passed: boolean;
  timedOut: boolean;
}

export interface InstantLevelStat {
  level: InstantLevel;
  total: number;
  due: number;
  mastered: number;
}

export interface InstantStats {
  attempts: number;
  passRate: number; // 0..100 over all attempts
  avgLatencySec: number; // passes only
  mastered: number;
  byLevel: InstantLevelStat[];
}
