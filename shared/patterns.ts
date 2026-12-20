// 型（パターン）練習の素材。YouTube 2 本（A: 20 パターン / B: 基本 35 パターン）の自動字幕から起こしたもの
// (docs/worklog.md 2026-12-20)。1 つの型を「聞いて真似る → スロットを入れ替えて言う → 同じ意味を別の型で言う」で回す。
// Worker はこの表を持たず、ページがリクエストに載せて渡す（生成プロンプトの材料）。

export type PatternGroup = 'A' | 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6';

export interface Pattern {
  id: string;
  group: PatternGroup;
  /** The frame with "~" where the slot goes. */
  frame: string;
  /** What it does, in Japanese (shown as the title). */
  nameJa: string;
  /** Usage note from the video, Japanese. */
  noteJa?: string;
  examples: string[];
  /** Frames that say the same thing: paraphrase targets ("I have to" <-> "I gotta"). */
  paraphrase?: string[];
  /** Drill level 1..5 (time limit / pass score come from shared/instant.ts). */
  level: 1 | 2 | 3;
}

export const PATTERN_GROUPS: Record<PatternGroup, string> = {
  A: '動画 A: 20 の型',
  B1: '動画 B: 気持ち・予定・義務',
  B2: '動画 B: 文をつなぐ',
  B3: '動画 B: would の使い方',
  B4: '動画 B: 使役・知覚動詞',
  B5: '動画 B: 名詞のかたまり・関係詞',
  B6: '動画 B: つなぎ言葉',
};

export const PATTERNS: Pattern[] = [
  // ---- A ----
  { id: 'a1', group: 'A', frame: "I'm not that ~", nameJa: 'やわらかい否定', examples: ["I'm not that hungry.", "I'm not that tired.", "I'm not that dumb.", "I'm not that into sports.", "I'm not that picky."], paraphrase: ["I'm not really ~", "I'm not so ~"], level: 1 },
  { id: 'a2', group: 'A', frame: "Why don't we ~?", nameJa: '控えめな提案', examples: ["Why don't we take a break?", "Why don't we grab some coffee?", "Why don't we meet at 7 a.m.?", "Why don't we order pizza?", "Why don't we talk about it later?"], paraphrase: ["Let's ~", 'How about ~ing?', 'Shall we ~?'], level: 1 },
  { id: 'a3', group: 'A', frame: "You don't want to ~", nameJa: 'やんわり忠告', examples: ["You don't want to eat that.", "You don't want to know.", "You don't want to say that.", "You don't want to overthink it.", "You don't want to rush it."], paraphrase: ["I wouldn't ~ if I were you", "You'd better not ~"], level: 2 },
  { id: 'a4', group: 'A', frame: "I'm in the middle of ~", nameJa: '何かの最中', examples: ["I'm in the middle of doing laundry.", "I'm in the middle of driving.", "I'm in the middle of work.", "I'm in the middle of getting ready.", "I'm in the middle of something."], paraphrase: ["I'm busy ~ing right now", "I'm ~ing at the moment"], level: 2 },
  { id: 'a5', group: 'A', frame: "I'd say ~", nameJa: '控えめな意見', examples: ["I'd say no.", "I'd say it's not necessary.", "I'd say it's not that bad.", "I'd say go for it.", "I'd say she knows what she's doing."], paraphrase: ['I think ~', 'If you ask me, ~'], level: 2 },
  { id: 'a6', group: 'A', frame: "It's starting to ~", nameJa: '少しずつの変化', examples: ["It's starting to rain.", "It's starting to make sense.", "It's starting to bother me.", "It's starting to feel real.", "It's starting to grow on me."], paraphrase: ["It's beginning to ~", "It's getting ~"], level: 2 },
  { id: 'a7', group: 'A', frame: 'What if ~?', nameJa: '仮定の心配・問いかけ', examples: ['What if it rains?', 'What if he says no?', 'What if I make a mistake?', 'What if I told you the truth?', 'What if she finds out?'], paraphrase: ['What happens if ~?', 'Suppose ~'], level: 1 },
  { id: 'a8', group: 'A', frame: "I can't get over ~", nameJa: '驚き・感嘆', examples: ["I can't get over how good this is.", "I can't get over how expensive everything is.", "I can't get over this scene.", "I can't get over what happened yesterday.", "I can't get over how much you've changed."], paraphrase: ["I can't believe ~", "I'm still amazed at ~"], level: 3 },
  { id: 'a9', group: 'A', frame: 'Tell me how ~', nameJa: 'やり方を聞く', examples: ['Tell me how you did it.', 'Tell me how you know that.', 'Tell me how I can improve.', 'Tell me how it went.', 'Tell me how I can make it up to you.'], paraphrase: ['How did ~?', 'I want to know how ~'], level: 2 },
  { id: 'a10', group: 'A', frame: 'You might want to ~', nameJa: 'やわらかい提案', examples: ['You might want to ask someone else.', 'You might want to call him back.', 'You might want to leave early.', 'You might want to double check that.', 'You might want to take a break.'], paraphrase: ['You should probably ~', 'It would be better if you ~ (past)', 'Maybe ~'], level: 2 },
  { id: 'a11', group: 'A', frame: 'I wonder ~', nameJa: '疑問・好奇心', examples: ['I wonder why.', 'I wonder how much this costs.', "I wonder how long it'll take.", 'I wonder what happened.', "I wonder why it's so crowded."], paraphrase: ["I'd like to know ~", 'Do you know ~?'], level: 2 },
  { id: 'a12', group: 'A', frame: "What I'm saying is ~", nameJa: '言いたいことを明確に', examples: ["What I'm saying is it's not your fault.", "What I'm saying is I need more time.", "What I'm saying is we need to talk.", "What I'm saying is you should be careful.", "What I'm saying is you don't have to do this alone."], paraphrase: ['My point is ~', 'I mean, ~'], level: 3 },
  { id: 'a13', group: 'A', frame: "It's high time to ~", nameJa: 'もう〜すべき時', examples: ["It's high time to get started.", "It's high time to make a decision.", "It's high time to clean up.", "It's high time to tell the truth.", "It's high time to upgrade my phone."], paraphrase: ["It's time to ~", 'We really should ~'], level: 3 },
  { id: 'a14', group: 'A', frame: "I'm here to ~", nameJa: '来た目的', examples: ["I'm here to pick you up.", "I'm here to drop this off.", "I'm here to return this.", "I'm here to pay my bill.", "I'm here to make sure you're okay."], paraphrase: ['I came to ~', "I'm here for ~"], level: 1 },
  { id: 'a15', group: 'A', frame: 'It would be better if ~ (past tense)', nameJa: '別案を勧める', noteJa: 'if の後ろは過去形', examples: ["It would be better if you didn't say anything.", 'It would be better if we talked in person.', 'It would be better if you asked her directly.', 'It would be better if you called the cops.', 'It would be better if you sent it to me.'], paraphrase: ['You might want to ~', "You'd better ~", 'I think you should ~'], level: 3 },
  { id: 'a16', group: 'A', frame: 'That sounds ~', nameJa: '感想を返す', examples: ['That sounds fun.', 'That sounds good.', 'That sounds familiar.', 'That sounds stressful.', 'That sounds made up.'], paraphrase: ['Sounds ~', 'That seems ~'], level: 1 },
  { id: 'a17', group: 'A', frame: 'It seems like ~', nameJa: '様子から判断', examples: ["It seems like it's going to rain.", 'It seems like everyone knows already.', "It seems like she's busy.", 'It seems like I made a mistake.', 'It seems like prices are going up.'], paraphrase: ['It looks like ~', 'Looks like ~', 'I guess ~'], level: 2 },
  { id: 'a18', group: 'A', frame: 'What are your plans for ~?', nameJa: '予定を聞く', examples: ['What are your plans for today?', 'What are your plans for after work?', 'What are your plans this weekend?', 'What are your plans for summer break?', 'What are your plans for the future?'], paraphrase: ['What are you doing ~?', 'Any plans for ~?'], level: 1 },
  { id: 'a19', group: 'A', frame: "I'm so glad ~", nameJa: '安心・うれしさ', examples: ["I'm so glad to see you.", "I'm so glad you like it.", "I'm so glad you're here.", "I'm so glad you're okay.", "I'm so glad I didn't give up."], paraphrase: ["I'm really happy ~", "It's great that ~"], level: 1 },
  { id: 'a20', group: 'A', frame: 'How are you enjoying ~?', nameJa: '楽しんでいるか聞く', examples: ['How are you enjoying college?', 'How are you enjoying married life?', 'How are you enjoying it so far?', 'How are you enjoying Japan?', 'How are you enjoying your new place?'], paraphrase: ['How do you like ~?', "How's ~ going?"], level: 2 },
  // ---- B1 気持ち・予定・義務 ----
  { id: 'b1', group: 'B1', frame: 'I wanna ~', nameJa: '〜したい', noteJa: 'want to は会話ではほぼ wanna。フォーマルでも使われる', examples: ['I wanna go home.', 'I wanna grab some coffee.', 'I wanna take the bus.', 'I wanna take a taxi.'], paraphrase: ['I want to ~', "I'd like to ~", "I feel like ~ing"], level: 1 },
  { id: 'b2', group: 'B1', frame: "I don't wanna ~", nameJa: '〜したくない', examples: ["I don't wanna go home yet.", "I don't wanna be late.", "I don't wanna grab food."], paraphrase: ["I don't want to ~", "I'd rather not ~"], level: 1 },
  { id: 'b3', group: 'B1', frame: "I'm gonna ~", nameJa: '〜する予定', noteJa: 'will とほぼ同じ', examples: ["I'm gonna go to the airport.", "I'm gonna go to bed early.", "I'm gonna take a nap.", "I'm gonna go."], paraphrase: ["I'm going to ~", "I'll ~", 'I plan to ~'], level: 1 },
  { id: 'b4', group: 'B1', frame: "I'm not gonna ~", nameJa: '〜するつもりはない', examples: ["I'm not gonna stay up late.", "I'm not gonna go out tonight.", "I'm not gonna argue about it.", "I'm not gonna change my mind."], paraphrase: ["I won't ~", "I'm not going to ~"], level: 1 },
  { id: 'b5', group: 'B1', frame: 'I gotta ~ / I have to ~', nameJa: '〜しなきゃ', noteJa: '意味の差はほぼない。I\'ve の \'ve は省略可', examples: ['I gotta do my homework.', 'I have to fix this.', 'I gotta pick up my kid.'], paraphrase: ['I have to ~', 'I gotta ~', 'I need to ~', "I've got to ~"], level: 1 },
  { id: 'b6', group: 'B1', frame: 'I think ~', nameJa: '〜だと思う', noteJa: '会話では that を省略', examples: ['I think you should leave.', "I think you'll be fine.", "I think he's right."], paraphrase: ['I feel like ~', "I'd say ~", 'I guess ~'], level: 1 },
  { id: 'b7', group: 'B1', frame: "I don't think ~", nameJa: '〜だと思わない', noteJa: '否定は後ろでなく I don\'t think を先に', examples: ["I don't think that's a good idea.", "I don't think it's gonna work.", "I don't think that's necessary."], paraphrase: ['I doubt ~', "I don't feel like ~"], level: 1 },
  { id: 'b8', group: 'B1', frame: 'I feel like ~', nameJa: '〜な気がする', noteJa: 'I think より感覚的。I think の言い換えに', examples: ["I feel like I'm gonna hurl.", "I feel like it's too late.", "I feel like he's avoiding me.", "I feel like she doesn't like me."], paraphrase: ['I think ~', 'I have a feeling ~', 'It feels like ~'], level: 1 },
  { id: 'b9', group: 'B1', frame: "I don't know if ~ / I'm not sure if ~", nameJa: '〜かどうかわからない', noteJa: 'if は「もし」ではなく「かどうか」', examples: ["I don't know if this is the best timing.", "You can call her, but I don't know if she'll answer.", "I don't know if this will help, but...", "I'm not sure if she heard me."], paraphrase: ["I'm not sure if ~", "I don't know whether ~", 'I wonder if ~'], level: 2 },
  // ---- B2 文をつなぐ ----
  { id: 'b10', group: 'B2', frame: '~, but ~', nameJa: '〜だけど〜', examples: ["I'm tired, but I'll go.", "I feel like I'm getting sick, but I'll do my best."], paraphrase: ['~, though', 'Even though ~, ~'], level: 2 },
  { id: 'b11', group: 'B2', frame: '~, and ~', nameJa: '〜して〜した（時系列）', examples: ['I opened the box and it was empty.', 'I called him and he answered right away.'], level: 1 },
  { id: 'b12', group: 'B2', frame: '~, and then ~', nameJa: '〜して、それから〜', noteJa: 'and は同じ場所、and then は別の場所の可能性も', examples: ['I got home and then took a shower.', 'I went to the supermarket and bought this.', 'We ate a bunch and then we talked for a couple hours.'], paraphrase: ['After ~, ~', '~ and after that ~'], level: 2 },
  { id: 'b13', group: 'B2', frame: '~, so ~', nameJa: '〜だから〜', noteJa: '会話では because より so が多い', examples: ["It's late, so I'm leaving.", 'I was hungry, so I had a burger.', "It's raining, so I'll stay home."], paraphrase: ['~ because ~', "~, that's why ~"], level: 2 },
  { id: 'b14', group: 'B2', frame: 'So, ~', nameJa: 'じゃあ／さて（話を切り替える）', examples: ["So, let's grab lunch.", 'So, did you finish your homework?', 'So, can we start the meeting?'], paraphrase: ['Anyway, ~', 'Okay, ~'], level: 1 },
  { id: 'b15', group: 'B2', frame: '~ once ~', nameJa: '〜したらすぐ', noteJa: 'Once を文頭に置くのは会話ではややおしゃれ・書き言葉寄り', examples: ["I'll know once I'm done.", 'You can eat once you finish.'], paraphrase: ['~ when ~', '~ as soon as ~', '~ after ~'], level: 2 },
  { id: 'b16', group: 'B2', frame: '~ when ~ / When ~, ~', nameJa: '〜するとき', noteJa: 'once より頻度が高く、文頭でも自然', examples: ["Call me when you're free.", 'When I eat a lot, I get tired.', "I'll let you know when I'm done."], paraphrase: ['~ once ~', 'Whenever ~, ~'], level: 1 },
  { id: 'b17', group: 'B2', frame: '~ because ~', nameJa: '〜なので', noteJa: "会話では 'cause とよく言う。Because を文頭に置くのは会話ではまれ", examples: ['I stayed home because it was raining.', 'I went back home because I forgot my keys.', "I stink because I didn't take a shower."], paraphrase: ['~, so ~', '~ since ~'], level: 2 },
  { id: 'b18', group: 'B2', frame: '~ until ~ / ~ till ~', nameJa: '〜するまでずっと', noteJa: 'until と till は同じ', examples: ["I'll stay awake until you come home.", 'I stayed up till morning.', "Don't open it until I say so."], paraphrase: ['~ till ~', '~ before ~ (negative)'], level: 2 },
  { id: 'b19', group: 'B2', frame: '~ if ~ / If ~, ~', nameJa: 'もし〜なら', noteJa: '真ん中は気軽、文頭はやや論理的・丁寧', examples: ['I can help if you want.', "Call me if you're free.", 'Come over if you have time.'], paraphrase: ['~ in case ~', '~ when ~'], level: 1 },
  { id: 'b20', group: 'B2', frame: "I'd ~ if ~ (past) / If ~ (past), I'd ~", nameJa: 'もし〜だったら〜するのに（仮定）', noteJa: '会話では were の代わりに was も多い。I would は I\'d', examples: ["I'd help if I had time.", "I'd buy it if it were cheaper.", "I'd call him if I knew his number.", "If I didn't have plans, I'd go tonight."], paraphrase: ["I would ~ if ~", "~, but I can't because ~"], level: 3 },
  // ---- B3 would ----
  { id: 'b21', group: 'B3', frame: "I'd say ~", nameJa: '〜だと思う（控えめな意見）', examples: ["I'd say this is one of the best burgers I've ever had.", "I'd say it's a good idea."], paraphrase: ['I think ~', 'I feel like ~'], level: 2 },
  { id: 'b22', group: 'B3', frame: "I'd ~ (used to)", nameJa: '昔よく〜したものだ', noteJa: 'used to と同じ', examples: ["I'd take the bus to school every day.", "On weekends, I'd stay up late."], paraphrase: ['I used to ~', 'I would always ~'], level: 3 },
  // ---- B4 使役・知覚 ----
  { id: 'b23', group: 'B4', frame: 'let A ~', nameJa: 'A に〜させてあげる（許可・放っておく）', examples: ['Let me explain.', 'Let us know.', 'Let me do it.', 'Let it go.', 'They let me wait.'], paraphrase: ['allow A to ~', 'Can I ~?'], level: 2 },
  { id: 'b24', group: 'B4', frame: 'make A ~ / make A + adjective', nameJa: 'A に無理に〜させる、原因で状態が変わる', examples: ["Don't make me laugh.", 'That made me nervous.', 'They made me wait.'], paraphrase: ['force A to ~', 'A got + adjective because of ~'], level: 3 },
  { id: 'b25', group: 'B4', frame: 'have A ~ / have A + past participle', nameJa: 'A に（頼んで）〜してもらう', examples: ["I'll have my assistant call you.", 'Can you have him sign this?', 'I had my phone repaired.', 'She had everyone laughing.'], paraphrase: ['get A to ~', 'ask A to ~'], level: 3 },
  { id: 'b26', group: 'B4', frame: 'get A to ~ / get A + past participle', nameJa: 'have A do と同じ意味でカジュアル', examples: ["I'll get him to sign this.", "I'll get him to call you.", 'I got my phone repaired.'], paraphrase: ['have A ~', 'ask A to ~'], level: 3 },
  { id: 'b27', group: 'B4', frame: 'see A ~ / see A ~ing', nameJa: 'A が〜する（している）のを見る', noteJa: 'doing は継続、do は瞬間。hear / notice も同じ', examples: ['I saw him singing.', 'I saw you leaving.', 'I saw her standing there.', 'I heard her walking.', 'I noticed him staring.'], paraphrase: ['I noticed A ~ing', 'I watched A ~'], level: 3 },
  // ---- B5 名詞のかたまり・関係詞 ----
  { id: 'b28', group: 'B5', frame: 'what + subject + verb / What ~ is ~', nameJa: '〜なこと（名詞のかたまり）', examples: ['What you need is a little food.', 'I was shocked by what he said.', 'What happened next was even worse.', "Tell me what's wrong.", "What's important is that you keep trying."], paraphrase: ['The thing (that) ~ is ~'], level: 3 },
  { id: 'b29', group: 'B5', frame: 'A (that) + subject + verb / A that + verb', nameJa: '〜が〜する A', noteJa: '主語が続くとき that は省略しがち', examples: ['The book I bought was expensive.', 'I hate apps that crash all the time.', 'I love movies that make me laugh.', 'I usually avoid restaurants that are too loud.', 'The only table available is by the window.'], paraphrase: ['A which ~', 'A ~ing'], level: 3 },
  { id: 'b30', group: 'B5', frame: '~, which + verb', nameJa: '前の文全体を受けて付け足す', examples: ['He replied to me in two minutes, which is impressive.', "He's super talented, which is awesome, but unreliable."], paraphrase: ["~, and that's ~", '~. That ~'], level: 3 },
  // ---- B6 つなぎ言葉 ----
  { id: 'b31', group: 'B6', frame: 'you know', nameJa: '①文頭「まあ」 ②文中のつなぎ ③文末「わかるでしょ」', examples: ['You know, it is what it is.', "You know, it's complicated.", 'I was like, you know, a little nervous.', "I'm just trying to be respectful, you know?"], level: 2 },
  { id: 'b32', group: 'B6', frame: 'like (filler)', nameJa: '①文頭「なんていうか」 ②文中のつなぎ', noteJa: '文末には置かない', examples: ["Like, I didn't know what to say.", 'Like, it was so awkward.', "I'm like so tired right now.", 'This is like really hard, you know.'], level: 2 },
  { id: 'b33', group: 'B6', frame: "It's like ~", nameJa: '〜みたいなもの／〜って感じ', examples: ["It's like a roller coaster.", 'Life is like a box of chocolates.', "It's like a second job.", "It's like you never get a break."], paraphrase: ["It's kind of like ~", "It's as if ~"], level: 2 },
  { id: 'b34', group: 'B6', frame: "I'm like / I was like, \"~\"", nameJa: '（心の中で）〜って思った／言った', noteJa: '話を臨場感のある語りにする', examples: ['He says 50 bucks and I\'m like, "Deal."', 'I saw him dancing on the table and I was like, "Bro, stop."'], paraphrase: ['I said, "~"', 'I thought, "~"'], level: 2 },
  { id: 'b35', group: 'B6', frame: 'I mean, ~', nameJa: '補足・言い直し・言い間違いの訂正', examples: ["It's pretty cheap. I mean, it's cheap for Singapore.", "It was good. I mean, it wasn't amazing. It was just good.", 'I need five tickets. I mean, four.'], paraphrase: ['Well, ~', 'What I mean is ~'], level: 2 },
];

export const PATTERN_TOPIC_PREFIX = 'pattern:';
export function patternOf(topic: string | null | undefined): Pattern | undefined {
  if (!topic || !topic.startsWith(PATTERN_TOPIC_PREFIX)) return undefined;
  const id = topic.slice(PATTERN_TOPIC_PREFIX.length);
  return PATTERNS.find((p) => p.id === id);
}

export const COMBO_TOPIC_PREFIX = 'combo:';
/** Topic key for a round that combines several patterns in one answer, e.g. "combo:b8+b10". */
export function comboTopic(ids: string[]): string {
  return COMBO_TOPIC_PREFIX + [...ids].sort().join('+');
}
/** The patterns a topic refers to: one for "pattern:x", several for "combo:x+y", none otherwise. */
export function patternsOfTopic(topic: string | null | undefined): Pattern[] {
  if (!topic) return [];
  if (topic.startsWith(PATTERN_TOPIC_PREFIX)) {
    const p = patternOf(topic);
    return p ? [p] : [];
  }
  if (topic.startsWith(COMBO_TOPIC_PREFIX)) {
    return topic
      .slice(COMBO_TOPIC_PREFIX.length)
      .split('+')
      .map((id) => PATTERNS.find((p) => p.id === id))
      .filter((p): p is Pattern => Boolean(p));
  }
  return [];
}

/** Three patterns for today, rotating by date so the whole set comes round every few weeks. */
export function patternsOfTheDay(dateKey: string, n = 3): Pattern[] {
  let h = 0;
  for (const ch of dateKey) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const start = h % PATTERNS.length;
  return Array.from({ length: n }, (_, i) => PATTERNS[(start + i * 7) % PATTERNS.length]);
}
