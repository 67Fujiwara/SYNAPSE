import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Sparkles, Volume2, X, Zap } from 'lucide-react';
import type { InstantItem } from '@shared/types';
import { INSTANT_MASTER_COUNT, LEVELS, levelSpec, type InstantLevel, type LevelSpec } from '@shared/instant';
import { COMBO_TOPIC_PREFIX, PATTERN_GROUPS, PATTERN_TOPIC_PREFIX, PATTERNS, comboTopic, patternsOfTheDay, patternsOfTopic, type Pattern, type PatternGroup } from '@shared/patterns';
import { localDate } from '@/lib/util';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Switch } from '@/components/ui/Switch';
import { useT } from '@/i18n';
import { starterItems } from '@/data/instantbank';
import { cx } from '@/lib/util';
import { useInstantDeck } from './useInstantDeck';
import { Drill, useDrillEngine } from './Drill';
import { useSettings } from '@/features/settings/SettingsProvider';
import { makeSynthesizer } from '@/lib/speech/factory';
import { primeMic } from '@/lib/speech/server-recognizer';
import { useServerStt } from '@/features/conversation/useServerStt';
import { api } from '@/lib/api/client';

const ROUND_SIZE = 10;
const RELAX_KEY = 'synapse.instant.relaxed';
const REPEATS_KEY = 'synapse.instant.repeats';
const RELAX_SEC = 3;

function readRepeats(): number {
  try {
    const n = Number(localStorage.getItem(REPEATS_KEY));
    return n >= 1 && n <= 3 ? n : 3;
  } catch {
    return 3;
  }
}

function readRelaxed(): boolean {
  try {
    return localStorage.getItem(RELAX_KEY) === '1';
  } catch {
    return false;
  }
}

/** Build one round: due items first (never-seen before others), then not-yet-due to fill up. */
export function buildRound(due: InstantItem[], later: InstantItem[], size = ROUND_SIZE): InstantItem[] {
  const fresh = due.filter((i) => i.attempts === 0);
  const seen = due.filter((i) => i.attempts > 0);
  const soon = [...later].sort((a, b) => Date.parse(a.dueAt ?? '') - Date.parse(b.dueAt ?? ''));
  return [...fresh, ...seen, ...soon].slice(0, size);
}

export function InstantPage() {
  const { t } = useT();
  const { settings } = useSettings();
  const deck = useInstantDeck();
  const engine = useDrillEngine();
  const { tts: serverTts } = useServerStt();
  const ttsEngine = settings.ttsEngine === 'server' && serverTts ? 'server' : 'browser';
  const synth = useMemo(() => makeSynthesizer(ttsEngine, settings.serverVoice), [ttsEngine, settings.serverVoice]);
  const [round, setRound] = useState<{ spec: LevelSpec; items: InstantItem[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // "gen:3" / "bank:1"
  const [note, setNote] = useState<string | null>(null);
  const [focus, setFocus] = useState('');
  const [relaxed, setRelaxedState] = useState(readRelaxed);
  const [repeatTarget, setRepeatTargetState] = useState(readRepeats);
  const setRepeatTarget = (n: number) => {
    setRepeatTargetState(n);
    try {
      localStorage.setItem(REPEATS_KEY, String(n));
    } catch {
      /* ignore */
    }
  };
  const [open, setOpen] = useState<InstantLevel | null>(null);
  const [openPattern, setOpenPattern] = useState<string | null>(null);
  const [patternQuery, setPatternQuery] = useState('');
  const [roundTitle, setRoundTitle] = useState<string | null>(null);
  const today = useMemo(() => patternsOfTheDay(localDate()), []);
  const [comboIds, setComboIds] = useState<[string, string]>(() => [today[0].id, today[1].id]);

  const setRelaxed = (v: boolean) => {
    setRelaxedState(v);
    try {
      localStorage.setItem(RELAX_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  const counts = useMemo(() => LEVELS.map((l) => ({ spec: l, ...deck.forLevel(l.level) })), [deck]);

  /** Start a round; a level with no drills yet gets its starter set first. */
  const start = async (spec: LevelSpec) => {
    // Inside the tap, before any await: iOS only grants the mic and audio output from a user gesture.
    if (engine === 'server') primeMic();
    synth.unlock();
    let { due, later } = deck.forLevel(spec.level);
    if (due.length + later.length === 0) {
      setBusy(`bank:${spec.level}`);
      try {
        due = await deck.add(starterItems(spec.level));
        later = [];
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
        return;
      } finally {
        setBusy(null);
      }
    }
    const items = buildRound(due, later);
    if (items.length === 0) return;
    setRound({ spec, items });
  };

  const addStarter = async (level: InstantLevel) => {
    setBusy(`bank:${level}`);
    try {
      const n = (await deck.add(starterItems(level))).length;
      setNote(n ? t('instant.added', { n }) : t('instant.nothingNew'));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const generate = async (level: InstantLevel) => {
    setBusy(`gen:${level}`);
    setNote(t('instant.generating'));
    try {
      const n = await deck.generate(level, focus.trim() || undefined);
      setNote(n ? t('instant.added', { n }) : t('instant.nothingNew'));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const generatePattern = async (p: Pattern) => {
    setBusy(`pat:${p.id}`);
    setNote(t('instant.generating'));
    try {
      const n = await deck.generate(p.level, undefined, p);
      setNote(n ? t('instant.added', { n }) : t('instant.nothingNew'));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** A round on one pattern; with no drills yet, 10 are generated first (needs the API). */
  const startPattern = async (p: Pattern) => {
    if (engine === 'server') primeMic();
    synth.unlock();
    let { due, later } = deck.forTopic(PATTERN_TOPIC_PREFIX + p.id);
    if (due.length + later.length === 0) {
      setBusy(`pat:${p.id}`);
      setNote(t('instant.generating'));
      try {
        const added = await api.generateInstant(p.level, 10, undefined, p);
        deck.absorb(added);
        due = added;
        later = [];
        setNote(null);
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
        return;
      } finally {
        setBusy(null);
      }
    }
    const items = buildRound(due, later);
    if (items.length === 0) return;
    setRoundTitle(`${p.nameJa} · ${p.frame}`);
    setRound({ spec: levelSpec(p.level), items });
  };

  /** Combination round: two patterns in every answer. Generates 10 when the pair has none yet. */
  const startCombo = async (ids: string[]) => {
    const pats = ids.map((id) => PATTERNS.find((p) => p.id === id)).filter((p): p is Pattern => Boolean(p));
    if (pats.length < 2 || new Set(ids).size < 2) return;
    if (engine === 'server') primeMic();
    synth.unlock();
    const topic = comboTopic(pats.map((p) => p.id));
    const level = Math.min(3, Math.max(2, ...pats.map((p) => p.level))) as InstantLevel;
    let { due, later } = deck.forTopic(topic);
    if (due.length + later.length === 0) {
      setBusy(`combo`);
      setNote(t('instant.generating'));
      try {
        const added = await api.generateInstant(level, 10, undefined, undefined, pats);
        deck.absorb(added);
        due = added;
        later = [];
        setNote(null);
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
        return;
      } finally {
        setBusy(null);
      }
    }
    const items = buildRound(due, later);
    if (items.length === 0) return;
    setRoundTitle(pats.map((p) => p.frame).join(' + '));
    setRound({ spec: levelSpec(level), items });
  };
  const generateCombo = async (ids: string[]) => {
    const pats = ids.map((id) => PATTERNS.find((p) => p.id === id)).filter((p): p is Pattern => Boolean(p));
    if (pats.length < 2 || new Set(ids).size < 2) return;
    const level = Math.min(3, Math.max(2, ...pats.map((p) => p.level))) as InstantLevel;
    setBusy('combo');
    setNote(t('instant.generating'));
    try {
      const added = await api.generateInstant(level, 10, undefined, undefined, pats);
      deck.absorb(added);
      setNote(added.length ? t('instant.added', { n: added.length }) : t('instant.nothingNew'));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  /** Pairs that already have drills, most practised first. */
  const combos = useMemo(() => {
    const byTopic = new Map<string, { total: number; due: number; mastered: number; attempts: number }>();
    const now = Date.now();
    for (const i of deck.items) {
      if (!i.topic?.startsWith(COMBO_TOPIC_PREFIX)) continue;
      const c = byTopic.get(i.topic) ?? { total: 0, due: 0, mastered: 0, attempts: 0 };
      c.total += 1;
      if (!i.dueAt || Date.parse(i.dueAt) <= now) c.due += 1;
      if (i.masteredCount >= INSTANT_MASTER_COUNT) c.mastered += 1;
      c.attempts += i.attempts;
      byTopic.set(i.topic, c);
    }
    return [...byTopic.entries()].sort((a, b) => b[1].attempts - a[1].attempts);
  }, [deck.items]);

  const playExample = (text: string) => {
    synth.unlock();
    void synth.speak(text, { rate: settings.rate, voice: settings.voice });
  };

  const patternRows = useMemo(() => {
    const q = patternQuery.trim().toLowerCase();
    return PATTERNS.filter((p) => !q || p.frame.toLowerCase().includes(q) || p.nameJa.includes(q) || p.examples.some((e) => e.toLowerCase().includes(q)));
  }, [patternQuery]);

  if (deck.error === 'token') {
    return (
      <Card className="flex items-center justify-between">
        <span className="text-sm text-ink-2">{t('talk.noToken')}</span>
        <Link to="/settings">
          <Button size="sm">{t('nav.settings')}</Button>
        </Link>
      </Card>
    );
  }

  if (round) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="font-display text-2xl font-semibold">
            {t('instant.title')} <span className="text-base font-normal text-ink-2">· {roundTitle ?? t(`instant.level.${round.spec.level}`)}</span>
          </h1>
          <button onClick={() => { setRound(null); setRoundTitle(null); }} className="text-ink-3 hover:text-ink" aria-label={t('common.close')}>
            <X />
          </button>
        </div>
        <Drill key={round.items.map((i) => i.id).join(',')} items={round.items} spec={round.spec} extraSec={relaxed ? RELAX_SEC : 0} repeatTarget={repeatTarget} synth={synth} onAttempt={deck.attempt} onPractice={(p) => void api.practice(p).catch(() => {})} onExit={() => { setRound(null); setRoundTitle(null); }} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">{t('instant.title')}</h1>
          <p className="mt-1 text-sm text-ink-2">{t('instant.intro')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm text-ink-2">
          <label className="flex items-center gap-2">
            <Switch checked={relaxed} onChange={setRelaxed} label={t('instant.relaxed')} />
            {t('instant.relaxed', { sec: RELAX_SEC })}
          </label>
          <label className="flex items-center gap-2">
            {t('instant.repeatCount')}
            <select value={repeatTarget} onChange={(e) => setRepeatTarget(Number(e.target.value))} className="h-8 w-16 py-0 text-sm" aria-label={t('instant.repeatCount')}>
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {deck.loading ? (
        <div className="h-40 animate-pulse rounded-xl bg-surface-2/60" />
      ) : (
        <div className="grid gap-3">
          {counts.map(({ spec, all, due }) => {
            const mastered = all.filter((i) => i.masteredCount >= INSTANT_MASTER_COUNT).length;
            const pct = all.length ? Math.round((mastered / all.length) * 100) : 0;
            const isOpen = open === spec.level;
            return (
              <Card key={spec.level} className={cx('flex flex-col gap-3', isOpen && 'border-accent/50')}>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent/15 font-display text-lg font-semibold text-accent">Lv{spec.level}</div>
                  <div className="min-w-0 flex-1 basis-[220px]">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-display text-base font-semibold">{t(`instant.level.${spec.level}`)}</span>
                      <span className="text-xs text-ink-3">
                        {t(`instant.cue.${spec.cueKind}`)} · {t('instant.limit', { sec: spec.limitSec + (relaxed ? RELAX_SEC : 0) })} · {t('instant.fastIn', { sec: spec.fastSec })}
                      </span>
                    </div>
                    <p className="text-sm text-ink-2">{t(`instant.level.${spec.level}.sub`)}</p>
                    <div className="mt-1.5 flex items-center gap-2 text-xs tabular-nums text-ink-3">
                      <span className="inline-block h-1.5 w-24 overflow-hidden rounded-full bg-surface-2">
                        <span className="block h-full bg-lime" style={{ width: `${pct}%` }} />
                      </span>
                      {t('instant.counts', { due: due.length, total: all.length, mastered })}
                    </div>
                  </div>
                  {/* Phone width: the buttons drop to their own row instead of squeezing the text. */}
                  <div className="flex basis-full items-center justify-end gap-2 sm:basis-auto">
                    <Button size="sm" variant="ghost" onClick={() => setOpen(isOpen ? null : spec.level)} aria-expanded={isOpen}>
                      <Plus size={14} /> {t('instant.more')}
                    </Button>
                    <Button size="sm" onClick={() => void start(spec)} disabled={busy !== null}>
                      <Zap size={14} /> {t('instant.start')}
                    </Button>
                  </div>
                </div>
                {isOpen && (
                  <div className="flex flex-col gap-2 border-t border-line/70 pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => void addStarter(spec.level)} disabled={busy !== null}>
                        <Plus size={14} /> {t('instant.addStarter')}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void generate(spec.level)} disabled={busy !== null}>
                        <Sparkles size={14} /> {busy === `gen:${spec.level}` ? t('instant.generating') : t('instant.generate')}
                      </Button>
                      <input
                        type="text"
                        value={focus}
                        onChange={(e) => setFocus(e.target.value)}
                        placeholder={t('instant.focus.placeholder')}
                        className="min-w-[200px] flex-1"
                        aria-label={t('instant.focus.placeholder')}
                      />
                    </div>
                    <p className="text-xs text-ink-3">{t('instant.generate.help')}</p>
                    {all.length > 0 && (
                      <ul className="max-h-48 divide-y divide-line/70 overflow-y-auto text-sm">
                        {all.map((i) => (
                          <li key={i.id} className="flex items-center justify-between gap-3 py-1.5">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-ink-2">
                                {i.cue}
                                {i.transform ? ` → ${i.transform}` : ''}
                              </span>
                              <span className="block truncate">{i.answer}</span>
                            </span>
                            <span className="shrink-0 text-xs tabular-nums text-ink-3">
                              {i.attempts > 0 ? `${i.bestScore}%${i.bestLatency !== null ? ` · ${i.bestLatency.toFixed(1)}s` : ''}` : '—'}
                              {i.masteredCount >= INSTANT_MASTER_COUNT && <span className="ml-1 text-lime">★</span>}
                            </span>
                            <button onClick={() => void deck.remove(i.id)} className="shrink-0 text-ink-3 hover:text-danger" aria-label={t('instant.delete')}>
                              <X size={14} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {/* ---- 型で練習 ---------------------------------------------------------------- */}
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">{t('instant.patterns')}</h2>
          <p className="mt-1 text-sm text-ink-2">{t('instant.patterns.sub')}</p>
        </div>
        <input type="search" value={patternQuery} onChange={(e) => setPatternQuery(e.target.value)} placeholder={t('instant.patterns.search')} className="h-9 w-56 text-sm" aria-label={t('instant.patterns.search')} />
      </div>
      {!patternQuery && (
        <Card className="flex flex-wrap items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-accent">{t('instant.patterns.today')}</span>
          {today.map((p) => (
            <Button key={p.id} size="sm" variant="outline" onClick={() => void startPattern(p)} disabled={busy !== null}>
              <Zap size={14} /> {p.frame}
            </Button>
          ))}
        </Card>
      )}
      {/* 組み合わせ: two patterns in one answer */}
      <Card className="flex flex-col gap-3" data-combo>
        <div>
          <h3 className="font-display text-base font-semibold">{t('instant.combo')}</h3>
          <p className="text-sm text-ink-2">{t('instant.combo.sub')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {([0, 1] as const).map((k) => (
            <select
              key={k}
              value={comboIds[k]}
              onChange={(e) => setComboIds((c) => (k === 0 ? [e.target.value, c[1]] : [c[0], e.target.value]))}
              className="h-9 max-w-[260px] text-sm"
              aria-label={t('instant.combo.pick', { n: k + 1 })}
            >
              {PATTERNS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.frame} — {p.nameJa}
                </option>
              ))}
            </select>
          ))}
          <Button size="sm" onClick={() => void startCombo(comboIds)} disabled={busy !== null || comboIds[0] === comboIds[1]}>
            <Zap size={14} /> {busy === 'combo' ? t('instant.generating') : t('instant.start')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void generateCombo(comboIds)} disabled={busy !== null || comboIds[0] === comboIds[1]}>
            <Sparkles size={14} /> {t('instant.generate')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setComboIds([today[0].id, today[1].id])}>
            {t('instant.combo.today')}
          </Button>
        </div>
        {combos.length > 0 && (
          <ul className="divide-y divide-line/70 text-sm">
            {combos.map(([topic, c]) => (
              <li key={topic} className="flex flex-wrap items-center justify-between gap-2 py-1.5" data-combo-row={topic}>
                <span>
                  <span className="font-medium">{patternsOfTopic(topic).map((p) => p.frame).join(' + ')}</span>
                  <span className="ml-2 text-xs tabular-nums text-ink-3">{t('instant.counts', { due: c.due, total: c.total, mastered: c.mastered })}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => void startCombo(topic.slice(COMBO_TOPIC_PREFIX.length).split('+'))} disabled={busy !== null}>
                  <Zap size={14} /> {t('instant.start')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {(Object.keys(PATTERN_GROUPS) as PatternGroup[]).map((g) => {
        const rows = patternRows.filter((p) => p.group === g);
        if (rows.length === 0) return null;
        return (
          <Card key={g} className="flex flex-col gap-1 p-3">
            <h3 className="px-2 pb-1 font-display text-sm font-semibold text-ink-2">{PATTERN_GROUPS[g]}</h3>
            <ul className="divide-y divide-line/70">
              {rows.map((p) => {
                const { all, due } = deck.forTopic(PATTERN_TOPIC_PREFIX + p.id);
                const mastered = all.filter((i) => i.masteredCount >= INSTANT_MASTER_COUNT).length;
                const isOpen = openPattern === p.id;
                return (
                  <li key={p.id} className="py-1.5" data-pattern={p.id}>
                    <div className="flex flex-wrap items-center gap-2 px-2">
                      <button onClick={() => setOpenPattern(isOpen ? null : p.id)} className="min-w-0 flex-1 text-left" aria-expanded={isOpen}>
                        <span className="font-medium">{p.frame}</span>
                        <span className="ml-2 text-sm text-ink-2">{p.nameJa}</span>
                        <span className="ml-2 text-xs tabular-nums text-ink-3">
                          Lv{p.level}
                          {all.length > 0 && ` · ${t('instant.counts', { due: due.length, total: all.length, mastered })}`}
                        </span>
                      </button>
                      <Button size="sm" onClick={() => void startPattern(p)} disabled={busy !== null}>
                        <Zap size={14} /> {busy === `pat:${p.id}` ? t('instant.generating') : t('instant.start')}
                      </Button>
                    </div>
                    {isOpen && (
                      <div className="mt-2 flex flex-col gap-2 rounded-lg bg-surface-2/50 px-3 py-2 text-sm">
                        {p.noteJa && <p className="text-ink-2">{p.noteJa}</p>}
                        <ul className="flex flex-col gap-1">
                          {p.examples.map((e) => (
                            <li key={e} className="flex items-center gap-2">
                              <button onClick={() => playExample(e)} className="shrink-0 text-ink-3 hover:text-accent" aria-label={t('instant.listen')}>
                                <Volume2 size={14} />
                              </button>
                              <span>{e}</span>
                            </li>
                          ))}
                        </ul>
                        {p.paraphrase && p.paraphrase.length > 0 && (
                          <p className="text-xs text-ink-3">
                            {t('instant.patterns.paraphrase')}: {p.paraphrase.join(' / ')}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" variant="outline" onClick={() => void generatePattern(p)} disabled={busy !== null}>
                            <Sparkles size={14} /> {t('instant.generate')}
                          </Button>
                          <span className="text-xs text-ink-3">{t('instant.patterns.how')}</span>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
      {note && <p className="text-xs text-ink-3">{note}</p>}
      {deck.error && deck.error !== 'token' && <p className="text-sm text-danger">{deck.error}</p>}
    </div>
  );
}
