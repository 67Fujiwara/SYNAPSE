# 作業メモ

## 2026-10-17 — Phase 1（MVP）を一から実装

- 仕様書 `docs/SYNAPSE_English_App_Spec.md` の Phase 1 を実装。構成は仕様どおり Vite + React 18 + TS + Tailwind / Workers + Hono / D1。
- **会話の中核は `src/features/conversation/useConversation.ts`**（半二重）。状態は `idle → listening → thinking → speaking → listening … → ended`。
  - 認識は `continuous + interimResults`。final が来て `silenceSec`（既定 1.2s）新しい interim が無ければ送信。
  - AI の返答は SSE で受け、`SentenceChunker` が文末を見つけるたびに TTS に流す。最後の文の `onend` でマイクを再開。
  - TTS 中の認識結果は `phaseRef !== 'listening'` で捨てる（自分の声の拾い込み対策）。タップで `interrupt()`。
  - `ttsGeneration` カウンタで「古い返答の TTS 完了」が新しい状態を壊さないようにしている。
- **Worker は Anthropic SDK の `messages.stream()` を使い、`text_delta` を `data: {"type":"text"}` に詰め替えてそのまま流す**（バッファしない）。
  会話は `claude-sonnet-5-5` + `output_config.effort: 'low'`（速度優先）、`max_tokens: 400` で短く。`stop_reason === 'refusal'` は一言で話題を変える。
- プロンプトは `worker/prompts/*.md`。`wrangler.toml` の `[[rules]] type="Text"` で import。順序は 共通 → 没入度 → モード → シナリオ（キャッシュの前方一致を保つため固定）。
- `/api/sessions` は冪等（同じ id なら前回分を daily_stats から引いてから足す）。オフライン再送で二重計上しない。
- 日付はクライアントが `X-Local-Date` ヘッダで送る（サーバーは UTC なので「今日」をサーバーで決めない）。
- Web Speech の型は lib.dom に無いので `src/lib/speech/webspeech.d.ts` に最小限を置いた。

### 検証
- `npm test` 14 件、`tsc -b`、`vite build` 通過（JS 608KB / gzip 188KB。recharts が大半）。
- `wrangler dev` でローカル D1 に対して全ルートを curl で確認（401 / health / sessions 冪等 / stats ストリーク / settings / chat SSE エラー）。
- Playwright + 偽の SpeechRecognition / speechSynthesis で 会話開始 → 発話 → 自動送信 → /api/chat → 終了 → サマリー → /api/sessions まで通した。コンソールエラー 0。
- **実機（マイク付き Chrome）と本物の API キーでは未確認。** README のチェックリストの ⬜ を次回確認する。

### 気づいたこと / 直したバグ
- SSE リーダーで `onEvent` を `try/catch` の中で呼んでいて、ハンドラの throw（API エラー）が握りつぶされていた → parse と呼び出しを分離。
- 偽の認識では発話時間が 0.3s になり WPM が 2000 を超えた → 語数に対して短すぎる計測は捨ててターンの長さで代替、WPM は 300 で頭打ち。
- headless Chromium には **ネイティブの `SpeechRecognition` がある**ので、テストで偽物を入れるときは `webkitSpeechRecognition` だけでなく両方を上書きする。

### 次（Phase 2）
1. セッション後レビュー `/api/review`（`claude-opus-5-5`、構造化出力で corrections / betterPhrases / wins）→ `reviews` テーブルは作成済み
2. シャドーイング（素材化・`boundary` イベントのカラオケ・§4.2 のアライメント採点・間隔反復）→ `shadow_items` / `shadow_attempts` 作成済み
3. 単語タップのポップアップ（IPA / 定義 / 例文）
4. My Work はシナリオ生成まで実装済み。会話中の「Say it differently」ヒントパネルは未実装

## 2026-10-18 — Phase 1.5: iPhone 対応の土台

- ユーザーの要望「iPhone でも使いたい。Phase 3 までに課題を解決しておく」→ iPhone 無しでできる準備を先に全部やった。詳細は `docs/iphone.md`
- **1 URL 化**: `wrangler.toml` `[assets]`（`directory=./dist`, `not_found_handling=single-page-application`, `run_worker_first=["/api/*"]`）。
  `npm run deploy` = build + `wrangler deploy`。Pages は使わない（CORS も `_redirects` も不要になる）。ローカルは `npm run preview:worker` で同じ形を確認（/ と /settings が 200 text/html、manifest・icon が 200、/api/* は Worker）
- **PWA**: manifest + icons（Chromium のキャンバスで SVG → PNG。`tools/` には入れていない。再生成は scratchpad の icons.mjs 相当）+ iOS メタ
- **push-to-talk**: `Phase` に `ready` を追加。`micMode: 'auto' | 'continuous' | 'push'`（auto は `isIOS()` で push）。`tapMic()` が ready→listening、listening→送信。
  `resumeListening()` が push では `ready` にして止まる（iOS Safari は gesture 無しで `recognition.start()` できない前提）
- **サーバー認識**: `ServerRecognizer`（MediaRecorder、タップで開始・タップで停止 → `/api/transcribe`）。Worker は OpenAI 互換 `/audio/transcriptions` に転送、`STT_API_KEY` が無ければ 501。
  `Recognizer` インターフェースはそのまま（仕様の「差し替え可能」を実際に 2 実装にした）。サーバー方式は結果が 1 クリップ 1 回なので `onResult` で即 `send()`
- **iOS 音声解錠**: `WebSpeechSynthesizer.unlock()` を Start talking のクリック内で呼ぶ。`MicAnalyser` は `AudioContext.resume()`
- 検証: tsc / vitest 14 / build 通過。iPhone UA のヘッドレス Chromium で 開始→ready→タップ→聞く→タップ→送信→（API エラー表示）→ready を確認、コンソールエラー 0。**実機 Safari は未確認**（チェックリストは docs/iphone.md）
- 今日のサポートで分かったこと: `.dev.vars` に curl コマンドをそのまま貼ってしまうケースがあった。Test connection がキーの先頭・末尾・文字数を出すようにしたので、次からはそこで気づける

## 2026-10-18 (続き) — 実機で会話成立 / 日本語字幕

- ユーザーの PC Chrome で会話が成立した（`sk-ant-usr-` 形式のキー + ワークスペース）。詰まった点は順に:
  `.dev.vars` に curl コマンドを貼った → 1 行目にワークスペース ID を貼った → キーの形式。Test connection を
  `messages.countTokens`（無料）で検査するようにしたので、認証・ワークスペースのどちらで落ちたかを設定画面で言える
- **`sk-ant-usr-` キーは `anthropic-workspace-id` ヘッダーが必要**（400 で教えてくれる）。`ANTHROPIC_WORKSPACE_ID` を
  `defaultHeaders` で付ける。ワークスペースの中で作ったキーなら不要
- **日本語字幕**（要望「モードによって英文の下に日本語」）: `/api/translate`（`claude-haiku-5-5`、`worker/prompts/translate.md`）。
  AI の行が確定してから裏で取りに行き `DisplayTurn.ja` に付ける（TTS を待たせない）。表示は没入度で分岐:
  Low = 常に表示 / Medium = 「訳」ボタンで開く（開いた回数を `jpHintCount` に記録、サマリーに出す）/ High = 取りに行かない。
  Playwright で 3 段を確認（`/api/translate` はモック）
- 気づき: React は `aria-pressed={undefined}` を属性ごと落とす。テストのセレクタが外れた。`Boolean()` で明示

## 2026-10-18 (続き) — Phase 2

- **レビュー** `/api/review`: `client.messages.parse` + `zodOutputFormat`（zod は **v4** が必要。v3 だと SDK の型が合わない）。
  モデルは `claude-opus-5-5`、`effort: 'medium'`。保存時に `sessions.error_rate` = 修正数 / 100 語 を書き戻す。
  会話終了 → `persistSession` が synced のときだけ生成（オフラインならレビュー画面の「レビューを作る」で後から）
- **シャドーイング**: 採点は `src/lib/align`（§4.2 どおり。置換コストは 同一 0 / 近い 0.5 / 違う 1 で DP、スコア = (一致 + 惜しい×0.5) / 参照語数）。
  間隔反復は `shared/srs.ts`（Worker の `recordAttempt` が計算）。カラオケは `useKaraoke`（`boundary` が来なければ文字数比例のタイマー）。
  Practice の認識は設定の `sttEngine` に従う（ブラウザ / サーバー）。final が来て 0.9 秒で採点、無音は 6 秒で打ち切り
- **単語ポップアップ** `/api/word`（haiku 5.5、構造化出力）。`Transcript` の AI 行を語ごとの `<button>` にした（`Tappable`）。
  没入度 High では日本語を出さない。「この文をシャドーイングに保存」は含んでいる文を `source: 'conversation'` で登録
- マイグレーション `0002_phase2.sql`（`reviews.term_notes`, `shadow_attempts.mode`）。**本番は `npm run db:migrate:remote` を忘れない**
- 検証: tsc / vitest 21 / build（JS 655KB, gzip 204KB）。Worker はローカル D1 で curl（重複スキップ・55%→翌日・95%→3 日・Recall で習得 +1）。
  ブラウザは AI 系の 3 エンドポイントをモックして デッキ → 練習 → 採点 → レビュー → 単語 → サマリー を通した
- 未着手: iPhone Chrome 向けの Workers AI Whisper（ユーザーの指示で Phase 2 を先に）。`[ai] binding="AI"` と
  `@cf/openai/whisper-large-v3-turbo`（入力 `audio: base64`）で `/api/transcribe` を置き換える。型は workers-types にある

## 2026-10-19 — サーバー認識（Whisper on Workers AI）と無音検出

- ユーザー: 「Chrome 内蔵の認識は精度が悪い」「iPhone は Chrome しか使わない」→ Workers AI の Whisper を標準に
- `wrangler.toml` に `[ai] binding = "AI"`。`/api/transcribe` は AI バインディングがあれば `@cf/openai/whisper-large-v3-turbo`
  （入力は base64、`vad_filter`、業界用語の `initial_prompt`）、無ければ従来の外部 API、どちらも無ければ 501
- **注意: `[ai]` があると `wrangler dev` はリモートのプロキシセッションを張る**（Workers AI はローカルでエミュレートされない）。
  ログインしていない環境では dev サーバーの `/api/*` が 500 になる。この sandbox がそれ。ユーザーの PC は `wrangler login` 済みなので動く
- `ServerRecognizer` を書き直し: AudioContext の RMS で VAD（適応ノイズフロア ×3、下限 0.012）。発話後 `silenceSec` の無音で
  クリップ終了 → アップロード → `onResult` → `send()`。`keepAlive` なら次のクリップを自動で開始（PC の常時オンで使える）。
  無音のままなら最大 45 秒で区切る。マイクストリームはクリップ間で持ち回り、`stop()` 後に解放
- `TalkPage`: `engine = 設定が server || (ブラウザ認識なし && Worker に stt あり) ? server : browser`。`useServerStt` が
  `/api/health` の `stt` を 1 回だけ見る。サーバー方式でも push を強制しない（micMode は設定どおり）
- 既定の `sttEngine` を `server` に変更（新規のみ。既存の D1 設定は `browser` のまま → 設定画面で切り替える）
- `*.tsbuildinfo` を git から外した（pull のたびに衝突していた）
- 検証: tsc / vitest 21 / build。Playwright + `--use-file-for-fake-audio-capture`（220Hz の音 2 秒 → 無音）で
  自動選択 → VAD → 40KB アップロード → 発言として表示 を確認。Whisper 本体は未確認（デプロイ後に実機）
- 教訓: `pkill -f "vite --port"` は自分のシェル（コマンド文字列にその語が入る）も殺す。`pgrep -f "[v]ite"` を使う
- 実機報告「話したことと全然違う」（"I press a car" / "Microsoft" / "I ate only Kitty"）。Chrome 内蔵のままか Whisper かは不明。
  切り分け用に **送ったクリップを聞き返す `<audio>`** と **Whisper / Browser のバッジ** を会話画面に出した。
  Whisper 側は `initial_prompt` に **AI の直前の発言** を入れて文脈で補正（`ServerRecognizer.context`）、`beam_size: 5`、
  `condition_on_previous_text: false`。録音は timeslice をやめて 1 クリップ 1 コンテナ

## 2026-10-19 — Phase 3

- `/api/progress`（`worker/db/progress.ts`）: 365 日ゼロ埋め、週次集計（月曜始まり、語数で重み付けした率）、モード別秒数（30 日）、
  シャドー集計、習得フレーズ。ストリークは `streakDetail`（7 日に 1 回の欠席を forgive、`freezeUsed` を返す）
- ミッション: ダッシュボードの `?mission=` → Talk が `scenario` に課題文を入れる（Worker の `buildChatSystem` は mode に関係なく scenario を付けるよう変更）。
  終了時 20 語以上で `/api/missions/done`（`daily_stats.mission_done`, `bonus_xp` +20、1 日 1 回）
- Level: `estimateLevel`（A2→B1→B2→C1 を飛ばさない。未達条件を列挙）。XP レベルは 100·n²。レーダーは `skillScores`
- グラフは dataviz の基準どおり: モード別は **1 色**（4 色のカテゴリ palette は CVD 検証で不合格だった）、ヒートマップは accent の 5 段階、レーダーは 1 系列
- エクスポート / インポート（`worker/db/transfer.ts`）。R2 があれば `exports/<date>.json` にも置く
- 録音: `ServerRecognizer.onClip` → `send()` で user turn を作った直後に `POST /api/recordings`（設定 `saveRecordings`）。
  **`recordings.turn_id` の FK を外した（0004）**: turn は終了時にしか D1 に入らないので FK 違反になった（ローカルで発覚）。
  レビュー画面の「会話の記録と録音」で再生（認証ヘッダが要るので blob URL 経由）。夜間 cron `0 3 * * *` で `recordingDays` より古い分を削除
- ローカル検証用に `wrangler.local.toml`（`[ai]` 無し、gitignore）。`[ai]` があるとログイン無しの sandbox では dev が 500 になるため
- 検証: tsc / vitest 31 / build（JS 747KB, gzip 229KB）。curl で progress / missions（冪等）/ export→import / recordings。Playwright でダッシュボード → ミッション会話 → 達成 → 進捗ページ
- 未着手: TTS の外部 API 差し替え（任意項目）。Whisper の実機精度は未確認のまま
- 実機報告: 黙っていても "Capture by GetTranscribed.com Capture by GetTranscribed.com" と認識される → **Whisper の無音ハルシネーション**。
  対策 3 段: (1) VAD を厳しく（閾値 0.02 / ノイズ床×4、5 フレーム連続で初めて「声」、声の合計 600ms 未満のクリップは送らない）
  (2) Whisper の `segments[].no_speech_prob` > 0.6 または `avg_logprob` < -1.0 は捨てる、`vad_filter: true` を戻す
  (3) `shared/hallucination.ts` のブロックリスト（字幕の決まり文句・URL・同じ句の繰り返し・単語 1 つの "you" など）。テスト付き
- 実機報告（シャドーイング Overlap）: 話している最中に全部緑で 100%。**スピーカーのお手本をマイクが拾い、それが認識されていた**
  （余計な語がお手本の前半 = 2 重取り）。speechSynthesis は OS 側の再生なので Chrome の AEC では消えない。
  対策: 再生終了まで採点しない、確定待ちを `silenceSec` に合わせる、Overlap/Shadow に「イヤホン推奨」、
  聞こえた語数 ≥ 1.6× かつ余計な語 ≥ 半分 なら「再生音を拾った」として採点しない。
  根本対策の候補: TTS を Workers AI（Chrome が再生する音）に替えれば `echoCancellation` が効く（仕様 11 の TTS 差し替え）

## 2026-10-20 — TTS を Workers AI（Deepgram Aura 2）に差し替え

- 要望: YouTube の話者（若いアメリカ人女性エンジニア、落ち着いた自然な話し方）のような声。本人の声の複製はしない。
  近い系統として米国女性・自然寄りの `luna` を既定に、設定で 40 声を試聴して選べるようにした
- `/api/tts`: `@cf/deepgram/aura-2-en`（`encoding: 'mp3'`）。出力の型は workers-types では `string` だが実体が
  ReadableStream / ArrayBuffer / base64 string / {audio} のどれでも受けるようにした（実機未確認）。R2 に `tts-cache/<sha256(voice|text)>.mp3` でキャッシュ
- `ServerSynthesizer`: speak() ごとに即 fetch（先読み）、再生は必ず順番どおり。`cancel()` は世代カウンタで古いキューを無効化。
  速度は `playbackRate`（Aura に rate は無い）。iOS 用 `unlock()` は無音 WAV を gesture 内で再生
- カラオケはサーバー音声のとき `audio.duration` 比例で単語を進める（`boundary` が無いため）
- 期待効果: speechSynthesis（OS 再生）と違い Chrome が再生する音なので、`echoCancellation: true` のマイクから消える → Overlap/Shadow のスピーカー漏れが減る
- 検証: /api/tts を WAV でモックし、speechSynthesis を消したヘッドレス Chromium で 開幕の一言 → 聞く → 返答 3 文が順に TTS へ → 聞くに戻る、設定の試聴 を確認。
  Aura 本体・音質・エコー消去の効き具合は実機で
- **ハマりどころ**: iOS 解錠用に「データ部が 0 バイトの data-URI WAV」を再生していたら、その後に作った別の Audio 要素が
  `playing` 直後に `pause`（位置 0）で止まり `ended` が来なかった（pause() も load() も呼ばれていないのに）。
  ヘッドレス Chromium で再現。対策: **音声要素は 1 つを使い回し**、解錠はその要素で 100ms の本物の無音 WAV（実行時に生成）を鳴らす。
  ついでに `ended` が来ない場合の保険タイマー（duration + 1.5s）を付けた

## 2026-10-20 — Phase 4: 瞬間英作文（5 段階レベル）

- 要望: 「最も有効な瞬間英作文のやり方」→「進めて。何段階かレベル設定できるように」
- 設計の芯: **お題を見てから最初の一語までの秒数**を主要指標にする（スコアだけだと「ゆっくり考えれば正解」になる）。
  レベルごとに `limitSec`（話し始めの制限）/ `fastSec`（自動化とみなす速さ）/ `passScore` を `shared/instant.ts` の `LEVELS` に持ち、Worker（生成プロンプト）と UI（タイマー・合否・習得）が同じ表を見る
- レベル: Lv1 基礎 (sentence, 6s) / Lv2 文型の切り替え (transform: 英文 + 「疑問文に」, 5s) / Lv3 仕事 (sentence, 4s) / Lv4 場面 (situation: 文を出さず複数正解 + 必須フレーズ, 4s, 合格 60) / Lv5 2 文 (situation, 3s)
- 採点 `src/lib/instant/score.ts`: お手本 + 別解のうち最も近いものと `align`。場面キューは `0.5 × アライメント + 0.5 × 必須フレーズの網羅率`
  （自由回答なので 1 つの文に寄せすぎない）。テスト付き
- 習得 `nextMastered`: 速い合格 +1 / 遅い合格は据え置き / 失敗 0。3 回で「自動化」(★)。間隔反復は `shared/srs.ts` を流用（失敗は翌日）
- 流れ (`Drill.tsx`): マイクは **ラウンド中ずっと ON**（`keepAlive`）。お題表示 → `onSpeechStart`（または最初の結果）で時計を止める →
  確定で採点 → お手本を自動再生 → **リピート 3 回はボタン無し**（result 中に聞こえた文がお手本に 80% 以上一致でカウント、3 回で自動的に次へ）。
  Space / Enter で次へ、Esc でスキップ。サーバー認識は VAD が 250ms 鳴ってから「声」と判定するので、その分を秒数から引く
- 生成 `/api/instant/generate`: Sonnet + `zodOutputFormat`。材料は 直近のレビューの添削 (`fixed`) と better phrases・最新の My Work シナリオ・同レベルの既存の答え（重複回避）。
  テーマ（任意）で絞れる。Whisper の `initial_prompt` にお手本を渡すと採点が甘くなるので渡さない
- 基本セット `src/data/instantbank.ts`（各レベル 8〜10 問）。問題の無いレベルは「始める」で基本セットが自動で入る
- D1 0005: `instant_items` / `instant_attempts`。`/api/progress` に `instant`、エクスポートにも入れた。合格 1 問 +2 XP（`daily_stats.bonus_xp`）
- UI: ナビ 7 項目（モバイルは `grid-cols-7`、390px で「瞬間英作文」が収まるのを確認）。ダッシュボードのカードは「今日やる問題 N 問」
- 検証: tsc / vitest 41 / build（JS 798KB, gzip 244KB。+50KB は Drill/InstantPage/基本セット）。curl で items（不正レベルを捨てる）→ attempts（SRS・mastered・XP）→ progress → export。
  Playwright で レベル一覧 → 基本セット → ラウンド通し（合格 / リピート自動進行 / 時間切れ / スキップ / サマリー）→ AI 生成（モック）→ 進捗 → ダッシュボード → 日本語 UI → モバイル幅
- 未確認: 実機の Whisper 経由の秒数と採点、Aura でのお手本再生、生成の品質。デプロイ側は `npm run db:migrate:remote` で 0005 が要る

## 2026-10-25 — 瞬間英作文の実機フィードバック 5 件

- 要望: (1) 話している言葉を表示 (2) 明らかなノイズを拾わない (3) リピート中の音声が次の画面に漏れて即 NG になる
  (4) リピート 3 回が機能しない (5) リピート画面でも聞こえた内容を出す
- **(3)(4) の根本原因は同じ**: マイクをラウンド中ずっと開けたまま、お手本の TTS 再生中も録音していた。再生音がクリップに混ざって
  Whisper に送られ、(a) お手本そのものが「リピート」として数えられる / 学習者の声と混ざって不一致になる、(b) 「次へ」の瞬間に
  録音中だったクリップが次のお題の答えとして採点される
  - `Recognizer` に `setMuted()` と `discardClip()` を追加（両エンジン）。お手本再生中はミュート（録音中のクリップは捨てる、
    解除時に新しいクリップから始める）。「次へ」で `discardClip()`。サーバー認識の結果には `clipStartedAt` を付け、
    お題を出した時刻より前に始まったクリップの文字起こしは捨てる（アップロード中だった分の対策）
  - 1 クリップに 3 回分入っていても数えられるよう `countRepeats`（答えの語数の窓をスライド）。テスト付き
  - **短縮形は同じ答え**（`expandContractions`: I'm = I am, can't = can not …）。実機で "I'm not" が "I am not" に対し 67% になっていた。
    シャドーイングはリズムが目的なので従来どおり展開しない（`align` 側は変えていない）
- (2) ノイズ: VAD を会話より厳しく（閾値 0.03・6 フレーム = 300ms）。それでも鳴った「声の始まり」に文字が付いてこなかったら
  （Whisper が空を返す = `onClip` の text が空）**お題に戻して時計を再開**（残り時間、最低 1.5 秒）。以前は 'speaking' のまま固まった。
  ブラウザ認識は speechend から 1.5 秒で同じ扱い
- (1)(5) 表示: お題の下に 聞いています… / 文字起こし中… / 残り秒数 とマイクのレベルバー（閾値の半分で色が変わる）。
  聞こえた文はお題カードに大きく出す。リピート欄は聞こえた文ごとに ✓/✗ と一致率の一覧。
  Whisper は話し終えてから文字になる（途中経過は無い）ので、ブラウザ認識のときだけ単語が随時出る
- 検証: vitest 50 / tsc / build。Playwright 2 本: ブラウザ認識（合格 → リピート 3 行 → 自動で次へ → 時間切れ → サマリー）と
  **偽マイク + サーバー認識**（トーンのバースト WAV をマイクに流し `/api/transcribe` をモック）: 聞いています → 文字起こし中 → 100% / 1.1s →
  バースト 3 回で自動的に次へ → 空の文字起こし（ノイズ）で時計が戻る → 「次へ」を録音中に押しても次のお題は NG にならない
- 未確認: 実機でのミュート解除の間（お手本の末尾がクリップに残らないか）、ノイズ閾値 0.03 が静かな部屋の声を落とさないか

## 2026-10-25 — iPhone Chrome で瞬間英作文のマイクが「拒否」になる

- 実機: ラウンド開始直後に「マイクの使用が拒否されました」。会話モードは動く
- 原因: Drill は `useEffect` の中で `recognizer.start()`（= `getUserMedia`）を呼んでいた。「始める」のタップ → state 更新 → 描画 → effect
  と進む間にジェスチャの文脈が切れるので、iOS は許可ダイアログを出さずに拒否する。会話モードはタップの中で直接マイクを開くので平気だった
- 対策: `primeMic()`（`server-recognizer.ts`）。タップハンドラの先頭、await の前に `getUserMedia` と `AudioContext` を起動して持っておき、
  `ServerRecognizer.start()` / VAD がそれを引き取る（`takePrimedStream` / `takePrimedCtx`）。同じ理由で TTS の `unlock()` もタップの中で呼ぶ必要が
  あるので、合成器は InstantPage が作って Drill に渡す形にした
- ついでに認識エンジンの選び方を会話と同じにした（`useDrillEngine`: サーバー指定、またはブラウザに認識 API が無い = iPhone Chrome ならサーバー）
- 検証: 偽マイクのテスト（primeMic 経由でストリームを取る経路）とブラウザ認識のテストの両方が通る。実機の確認待ち

## 2026-11-01 — 屋外のイヤホンマイクでノイズを拾い続けて会話が終わらない

- 実機: 外でイヤホンマイクを使うと、黙っていてもクリップが送られ続け、AI が返事をし続ける
- 対策 4 段:
  1. **マイク感度の設定**（設定 → 音声入力 → マイク感度: 高 / 普通 / 低）。`VAD_PRESETS`（`server-recognizer.ts`）。
     「低」は 閾値 0.05・声の判定 400ms 連続・周囲の 4 倍・声の合計 800ms 以上・クリップ上限 20 秒・サーバーの厳しい判定
  2. **ノイズ床は「直近 2 秒の 20 パーセンタイル」**（`FLOOR_WINDOW`）。前の「上がるときはゆっくり追従する平均」は、一度閾値が声の高さに
     入ると声そのものを学習して閾値が声の上に逃げる（テストで再現: 2 回目以降のバーストが一切拾えなくなった）。声は息継ぎで
     途切れるのでパーセンタイルは上がらず、車や電車の連続音だけが床を上げる。8 秒間途切れず大きい音は「定常ノイズ」として
     床にして（`STEADY_NOISE_FRAMES`）そのクリップは捨てる
  3. **サーバーの厳しい判定**（`noisy=1` → `lowConfidence(segments, strict)`: no_speech_prob > 0.35 / avg_logprob < -0.8）。テスト付き
  4. **安全網**（`useConversation`）: 常時オンで 1〜2 語の発言が 3 回続いたら（`NOISE_STREAK`）、その回は「タップして話す」に切り替えて
     案内を出す（`forcedPush`）。ノイズの文字起こしは「Hmm.」「you」のような短い語になりやすい
- シャドーイングと瞬間英作文も同じ感度を使う（ドリルは自分の下限 0.03 / 300ms より緩くはしない）
- **テスト治具のハマりどころ**: 偽マイクの音を純音にしていたら、会話で一度マイクを閉じて開き直した 2 本目のストリームから
  Chrome の noiseSuppression が純音を「定常ノイズ」として消し、rms が 0.4 → 0.05 に落ちた（アプリの不具合ではない）。
  周波数スイープ + 4Hz の包絡（`make_wav.mjs`）にしたら通った。声はこれで拾えるが、実機の騒音でどう振る舞うかは要確認
- 検証: vitest 52 / tsc / build。Playwright: 常時オン + 感度「低」+ 文字起こしモック "Hmm." → 3 回で「タップして話す」に落ちて
  以降アップロード 0。瞬間英作文の偽マイクテストもそのまま通る
- 未確認: 実機の屋外で「低」が声を落とさないか、安全網が本物の短い返事（"Yes." が 3 回）で誤発動しないか

## 2026-11-01 — 10 人・あらゆる場面の通しテスト（会話の状態機械の洗い出し）

- 要望: 「10 人のネイティブ・非ネイティブがスムーズに会話できるよう、あらゆるシーンでテストしてバグを無くす」
- 作ったもの: `test/e2e/personas.mjs`（会話 13 場面・91 チェック）/ `personas2.mjs`（他画面 6 場面・33 チェック）/
  `conv_push_server.mjs`（iPhone の本番経路 = タップして話す + Whisper、偽マイク）。偽の認識・合成と AI のモックで、
  Talk の `data-phase` / `data-turns`、Transcript の `data-role` / `data-text` を見て状態機械を検証する（この 4 属性はテスト用に足した）
- 見つけて直した本体のバグ:
  1. **終了時に未送信の言葉が消える**: 黙って 1 秒経つ前に「終了」を押すと、認識済みの最後の発言がセッションに入らなかった
     （`end()` が draft を捨てていた）→ 最後の user ターンとして保存する
  2. **前の失敗のエラー文が残り続ける**: 返答が 1 回失敗（SSE の error / 500）すると、次の往復が成功しても赤い文が消えなかった → 送信時に消す
  3. **iPhone で「タップ → 何も言わずにタップ」で固まる**: サーバー認識は音の無いクリップを黙って捨てていたので、`transcribing` のまま
     待ち続けた（シャドーイングも「採点中…」のまま）。捨てたクリップでも空の結果を返す（`resultCb({final:''})` + `onClip(blob,'')`）ようにして、
     会話は ready に戻る / シャドーイングは採点待ちを解く
  4. **ターンごとにマイクを取り直していた**: 半二重で `stop()` するたびにストリームを閉じていた。iOS ではジェスチャ無しの再取得が
     失敗しうるし、Chrome の音声処理（NS/AEC）が毎回リセットされる（テストで純音が 2 本目から消えたのはこれ）。
     `stop()` はストリームを保持し、`release()`（画面の終了・セッション終了）で返すように分離
- 設計どおりで直さなかったもの: AI が話している間の発言は拾わない（半二重）。間の長い人は `silenceSec` を伸ばす。
  push モードでも無音で自動送信される（Whisper 経路と同じ挙動）
- ハーネスの落とし穴: Playwright の click は disabled なボタンが有効になるまで待つ（「考え中にタップしても無視」を試すときは `isDisabled()` を見る）。
  待ち合わせは「user 行が増える → phase が listening/ready に戻る」の 2 段で取る（即時のモックだと thinking/speaking を取り逃す）
- 検証: vitest 52 / tsc / build（gzip 249KB）。personas 91/91、personas2 33/33、conv_noise、conv_push_server、instant_server、instant すべて通過

## 2026-11-01 — シャドーイングのカラオケ強調が音声とずれる（サーバー音声）

- 実機: 青い強調が話しているタイミングと合わない。Aura の mp3 には単語の時刻が無いので、文字数の割合 × 全長で進めていた。
  先頭の無音（Aura は 100〜300ms ある）と句読点の間がそのまま「ずれ」になり、速い単語・長い単語の差も出ない
- 対策 `src/lib/speech/wordtiming.ts`（純関数・テスト付き）: 受け取った音声を `decodeAudioData` で復号 → 10ms の RMS →
  最大値の 8% 以上を「声」、120ms 以下の切れ目は繋ぐ → 声の区間（先頭無音と間が除かれる）に単語を **音節数 + 0.6 の重み**で並べる。
  句読点で切った句の数と声の区間の数が一致すれば句ごとに区間を割り当てる。強調は `requestAnimationFrame` で
  `audio.currentTime` を見て動かす（タイマーではないので速度変更やバッファリングでずれない）。復号できなければ従来の方式に戻る
- 音節: 母音群 + 子音の後の y（try / happy）、語末の silent e を引く（-le は残す）
- 検証: 無音 0.4s → 声 0.5s → 間 0.3s → 声 1.2s の WAV を /api/tts のモックにして、無音中は "Not"、1 句目は Not/bad.、間は bad.、
  2 句目の頭で Just、終盤は Monday. になることを確認（`test/e2e/karaoke.mjs`）。実機の Aura でも同じ理屈で合うはず

## 2026-11-01 — 瞬間英作文「お手本を 3 回リピート」が一度もカウントされない

- 実機（PC・Whisper + Aura）: リピート欄に何も出ず、3 つの点が埋まらない。ヘッドレスの偽マイクでは再現しない
  （偽マイクは自分の再生音を拾わない）
- 原因の見立て: お手本の再生中、マイクはミュートしているが **VAD のノイズ床（直近 2 秒の 20 パーセンタイル）には
  再生音のフレームを入れ続けていた**。スピーカーの音は声より大きいので床が上限まで上がり、再生直後 2 秒間は
  閾値が声の数倍になって、直後に言ったリピートが「声」にならない（感度「低」だと上限 0.1 × 4 = 0.4 で事実上何も通らない）
- 対策: ミュート中は床の履歴に入れない。ミュート解除時に履歴を空にする（再生中に漏れた音は部屋の音ではない）。
  解除後に `start()` をもう一度呼ぶ（冪等）。リピート欄に「マイク ON — どうぞ」/「マイクが止まっています」を出して状態が分かるようにした
- 検証: 偽マイク + サーバー TTS（WAV モック）の通しテスト、iPhone の push 経路、どちらも通過。実機で要確認

## 2026-12-19 — 瞬間英作文のリピートが「連続」に反応しない（PC）

- 実機: リピート欄が反応しない / 続けて 3 回言っても数えない。前回の床リセットの修正（de9955b）はこの時点で未デプロイだった可能性もあるが、
  Whisper 経路そのものが「黙ってから 1 秒後に 1 クリップ」なので、連続で言う練習には構造的に向いていない
- 対策: **PC ではリピートの間だけ Chrome の Web Speech API を使う**（`liveRec`、`Drill.tsx`）。話した端から単語が出て（interim）、
  文が揃った瞬間にカウント、続けて言えばその数だけ数える。Whisper はその間ミュート（クリップを送らない）。
  Chrome は 1 文を複数の final に割って返すことがあるので、一致しなかった断片は `liveBuf` に溜めて次と繋げ、1.5 秒音沙汰が無ければ
  ✗ として記録する。iPhone（API 無し）とブラウザ認識が無い環境は従来どおり Whisper のクリップで数える
- **リピート回数を 1〜3 で選べる**（レベル一覧の右上、`synapse.instant.repeats`）。3 回が重いときは 1 回にして回数をこなす
- 検証: `test/e2e/instant_live.mjs`（Whisper の偽マイクで答え → 偽の Web Speech で interim 表示 → 2 分割の文が 1 回と数えられる →
  1 つの final に 2 回分で自動的に次へ → 次のお題で live が止まり Whisper が戻る）。`instant_server.mjs` は Web Speech 無し（iPhone 相当）に変更して
  Whisper だけの経路を維持。新しいコンテナになったので `.dev.vars` / `wrangler.local.toml` / `test/e2e/node_modules`（playwright-core への
  シンボリックリンク、gitignore 済み）を作り直した

## 2026-12-19 — 答える側にもリアルタイム文字起こし（PC）

- 要望: お題に答えている最中も、話した言葉をその場に出してほしい（Whisper は黙ってから出るので手応えが無い）
- 対策: PC では答える間も Chrome の認識を Whisper と並走させる（`showCue` で `liveRec.start()`）。interim をお題の下に流し、
  最初の単語が出た時点で時計を止める（Whisper の VAD より早く正確）。**採点は今までどおり Whisper**。Whisper が空を返した
  （ノイズ扱いになった）ときだけ、Chrome が聞いた文（2 語以上）を答えとして採点する（`onClip` の空の分岐）
- 検証: `instant_live.mjs` に 2 つ追加: お題の下に interim が出る / Whisper が空のときに Chrome の文で 100% になる。iPhone 相当と
  ブラウザ認識の経路も通る

## 2026-12-19 — 「next question」と言ったら次へ（音声コマンド）

- 要望: 何度言ってもリピートがクリアできないとき、「ネクストクエスチョン」と言えば次に移ってほしい
- 対策 `src/lib/instant/commands.ts`（`isNextCommand`、テスト付き）: 5 語以内で `next (question|one|please)` / `skip (it|this)` / `pass` / `give up`
  （先頭の okay / yeah などは無視）。お手本に next / skip / pass が含まれる文（"What's next?"）では発火しない。
  リピート中なら `next()`、答えている最中なら時間切れ扱いで結果へ。Chrome の認識と Whisper の両方の final で見る
- リピート欄に 2 回以上失敗したら「詰まったら「next question」と言えば次へ進みます」を出す
- 検証: `instant_live.mjs` に「next question → 3/10」「skip → Time's up」を追加。3 経路とも通過

## 2026-12-19 — 「聞いています…」が長い / 「retry」で言い直し

- 実機: 答えたあと「聞いています…」が長く、言い直すと前の文に継ぎ足されて二重になる
- 原因: PC でも採点を Whisper だけに頼っていた。Whisper の結果は「黙ってから無音 1.2 秒 + アップロード + 推論」で 2〜3 秒後。
  その間 Chrome の文はもう手元にあるのに待っていた
- 対策:
  1. **Chrome の文が合格点ならその場で採点**（Whisper を待たない）。不合格なら Whisper を最長 2.5 秒待ち（`LIVE_WAIT_MS`）、
     来なければ Chrome の文で採点。両方あるときは **一致率の高い方**で採点する（`bestHeard`。同じ発話の 2 つの書き起こしなので）
  2. ドリルのクリップの無音判定は最長 1.0 秒に固定（会話の設定が長くても引きずらない）
  3. **「retry」「try again」「one more time」「start over」「again」で言い直し**（`isRetryCommand`、テスト付き）。答えている最中なら
     聞いた文と録音中のクリップを捨てて聞き直し（時計は最初の発話で止まったまま）、リピート中ならリピートの記録を消す。
     お手本に again などが含まれる文では発火しない。「OK、もう一度どうぞ。」を 1.8 秒表示
  4. Chrome の final が来たらマイク状態を「文字起こし中」にする（「聞いています…」が延々と出ない）
- 検証: `instant_live.mjs` を組み直し: 誤答 → retry で消える → 正答で 3ms で結果 / Whisper 無応答 + 誤答で 2.5 秒後に判定 /
  next question / skip / Chrome 無音で Whisper だけでも判定。iPhone 相当とブラウザ認識の経路も通過

## 2026-12-19 — 「マイク ON / OFF」がチャタリング

- 原因: PC では Whisper 用の録音と Chrome の認識の 2 本が動いていて、どちらもクリップの切れ目・セッションの再開のたびに
  off → on を報告する。表示は最後に来た報告をそのまま出していたので、数百 ms ごとに ON/OFF が入れ替わった
- 対策（`reportMic`、`Drill.tsx`）: 2 本の状態を OR で持ち、ON は即時、OFF は 600ms 続いたときだけ表示する
- 検証: 1.5 秒ごとにセッションが切れる偽の認識 + 偽マイクで 12 秒間 50ms ごとに表示を見て、切り替わり 0 回・OFF 0 回
  （`scratchpad/pw/micflicker.mjs`。CHROME_PATH=/usr/bin/google-chrome を使う）

## 2026-12-19 — シャドーイングにも「retry」「next question」

- 瞬間英作文と同じ `isNextCommand` / `isRetryCommand` を `Practice.tsx` に接続
  - 録音中（attempt）: 「retry」で聞いた文と録音中のクリップを捨てて聞き直し、「next question」で中断して次の文へ
  - 採点後: 「retry」でもう一度最初から（Overlap / Shadow なら再生込みで `speak()`）、「next question」で次へ
  - 採点後もマイクを**コマンド待ち**で開けておく（`modeRef = 'command'`。コマンド以外は無視）。PC + Whisper の構成では
    Chrome の認識（`cmdRec`）を画面にいる間ずっと動かし、お手本の再生中だけ止める。iPhone は本体の認識を keepAlive で使う
  - ボタンの「聞いています」はコマンド待ちでは出さない（`attempting && listening`）
- コマンド判定の見直し: 「next question」なのに答えに next が含まれる文（"… FAT next Friday."）で発火しなかった。
  単語単位の除外をやめ、**コマンド本体の語列がそのまま答えの中に現れるときだけ**除外する（`partOfAnswer`: "What's next?" の「next」、
  "Could you say it again?" の「say it again」は除外、「next question」は通る）。テスト追加
- 検証: `test/e2e/shadow_voice.mjs`（ブラウザ認識: 誤答 → retry で消えて聞き続ける → 採点 → try again で再挑戦 → next question で次の文 /
  サーバー認識: 開いた時点でコマンド待ちが動き、next question で次へ）。瞬間英作文の live と personas2 の shadowing も通過

## 2026-12-19 — 会話（発話モード）にも「retry」「next question」

- 会話では意味を変えた: **「retry」= 直前のやり取り（自分の発言と AI の返事）を取り消して言い直す**（`undoLast`: 表示の turns と
  モデルに送る history の両方から消す）。文の途中で「retry」と言えば（ブラウザ認識で下書きが溜まっているとき）下書きだけ消す。
  **「next question」= 別の質問を頼む**: 画面には出さない隠しメッセージ `SKIP_DIRECTIVE` をモデルに送る（turn にも保存にも語数にも入れない）
- 会話用はコマンドの形を絞った（`CommandOptions.conversation`）: 「again」「one more time」「say it again」「next」単体は普通の会話なので
  コマンドにしない。効くのは retry / try again / start over / redo / reset / take that back と next question / next one / skip / pass
- `send()` を `sendText(text, hidden)` に分け、コマンド判定を先頭に置いた。確認の一言は `state.note` → `talk.note.*`。モード選択画面に案内を 1 行
- 半二重なので AI が話している間は聞いていない。取り消したいときは返事が終わってから（または画面をタップして止めてから）言う
- 検証: personas に `voice-commands` 場面（1 往復 → retry で 2 ターン消える・リクエスト無し → 途中 retry で下書きだけ消える →
  next question で隠しメッセージが送られ別の質問が返る・user ターン増えず → 「could you say that again」は普通のターン → 保存は残したターンだけ）。
  会話 14 場面すべて通過、iPhone の push 経路も通過

## 2026-12-20 — 型で練習（YouTube 2 本の 55 パターン）

- 要望: 動画のように「頻出の型を、スロットを入れ替えながら・言い換えながら」練習したい。資料（字幕から起こした 55 パターン）を受け取った
- 素材 `shared/patterns.ts`: 動画 A の 20 型 + 動画 B の 35 型。各型に frame（"I'm not that ~"）・日本語の役割・注意・例文・
  **同じ意味の別の型（paraphrase）**・レベル。この表は Worker に置かず、ページがリクエストに載せて送る
- 問題は AI 生成（`/api/instant/generate` に `pattern` を渡す）。1 つの型につき 10 問を **3 種のミックス**で作る:
  sentence 6 割（日本語 → その型で言う。スロットは仕事と日常から新しく）/ situation 2 割（場面 → その型で。keywords = 型の固定語）/
  transform 2 割（同じ意味の別の型の英文 → この型で言い換える。paraphrase が無い型は作らない）。`kind` を構造化出力に追加し、
  レベルのラウンドではサーバー側で上書き。topic は `pattern:<id>`、hint は `型: <frame>`。重複排除は同じ topic の中で見る
- 画面: 瞬間英作文の下に「型で練習」。検索（英語・日本語・例文）/ 今日の 3 つ（日付で回る）/ グループごとの一覧（行に Lv と 今日・全・自動化）/
  行を開くと注意・例文（▶ で Aura が読む）・同じ意味の別の型・「AI で 10 問作る」。「始める」は問題が無ければ 10 問作ってから始める。
  ドリル中はお題の上に「型: …」を常に出す（`patternOf(item.topic)`）。ラウンドは既存の Drill をそのまま使う（retry / next question も効く）
- 動画の学習方針との対応: 声に出してリピート = リピート ×N / 同じ型で一部を入れ替える = sentence・situation / 言い換え = transform /
  型の組み合わせ = 次の候補（2 つの型を選んで合成文を作る）
- 検証: `shared/patterns.test.ts`（55 件・一意・今日の 3 つ）、Worker は pattern 付きリクエストをモデル呼び出しまで通す（鍵無しの 401 で確認）、
  `test/e2e/patterns.mjs`（一覧 55 / 検索 / 例文の再生 / 生成をモックして始める → お題の上に型 → 採点 → 行の件数）

## 2026-12-20 — 型の組み合わせ練習

- 動画の最後の段階「習った型を組み合わせる」。2 つの型を選ぶと、**両方を 1 つの答えで使う**問題を 10 問作る
  （`/api/instant/generate` に `patterns: [..]`。sentence 7 割 + situation 3 割、transform は作らない。答えの語数は +6 まで許容）
- topic は `combo:<id1>+<id2>`（id をソートして順序に依存しない。`comboTopic` / `patternsOfTopic`、テスト付き）。
  レベルは 2 つの型の最大（2〜3 に収める）。お題の上には「型: A + B」
- 画面: 「型を組み合わせる」カード。型を 2 つ選ぶ（既定は今日の 3 つの先頭 2 つ）→ 始める / AI で 10 問作る / 今日の組。
  作った組は下に行で並び（練習回数順）、件数と「始める」
- 検証: `patterns.mjs` に組み合わせの流れを追加（b8 + b10 を選ぶ → 生成のリクエストに 2 つ入る → お題に両方の型 → 採点 → 行に件数）。
  Worker は `patterns` 付きをモデル呼び出しまで通す

## 2026-12-21 — ダッシュボードの「直近 7 日の発話分数」が 0 のまま

- 症状: 練習しているのにホームのグラフが全日 0。右上の合計（9 セッション · 3 分 · 214 語）だけ数字が出ていた
- 原因: `daily_stats`（グラフ・連続日数・今日の目標の元）に書いていたのは **会話セッションの保存 (`saveSession`) だけ**。
  瞬間英作文の回答・リピート、シャドーイングの試行は `instant_attempts` / `shadow_attempts` に残るだけで、日次の発話秒数・語数には
  一切足していなかった。合計の行も `sessions` テーブル（会話のみ、全期間）から出していた。グラフは「壊れている」のではなく
  「会話しか数えていなかった」
- 直し（Worker）: `worker/db/daily.ts` に `addPractice(db, date, sec, words)`（`daily_stats` の `speaking_sec` / `words` に加算、
  セッション数は増やさない。1 回の寄与は 120 秒・2000 語で頭打ち）。
  `/api/instant/attempts` は `durationSec`（話し始め → 確定の秒数）を受け取り、聞き取った語数と一緒に足す。
  `/api/shadow/attempts` は既に受けていた `durationSec` と お題の語数を足す。
  新設 `POST /api/practice { sec, words }` はドリルのリピート分（試行としては記録しないもの）
- 直し（画面）: `Drill.tsx` の `finalize` が `durationSec` を送る。リピートは数えたときに「前のリピートからの経過（1 回 6 秒まで）」と
  「答えの語数 × 回数」を貯め、次の問題へ進むとき / 結果画面で retry したときに `onPractice` で 1 回だけ送る（`InstantPage` → `api.practice`）
- 連続日数・活動日は `sessions > 0` ではなく **`sessions > 0 OR speaking_sec > 0`**（`stats.ts` / `progress.ts`）。
  会話をしなかった日もドリルかシャドーイングをしていれば途切れない。合計の分・語数は `daily_stats` の合計に変えた
  （セッション数だけ会話の回数のまま。ラベルを「会話 N 回 · 合計 M 分 · W 語」に）。グラフの下に「会話・シャドーイング・瞬間英作文で
  実際に話した時間の合計」の注記
- 検証: ローカル Worker に curl で 回答 4.26 秒 + シャドーイング 5.5 秒 → 今日の `speakingSec` +9.8 / `words` +16、`/api/practice` の
  99999 秒は 120 秒で頭打ち・負の語数は 0。会話 0 回の日が `streak` に入る（1 → 2）。
  `instant_live.mjs` に「試行が秒数を運ぶ / リピート 3 回で `/api/practice` が語数 15・6 秒以内で 1 回飛ぶ」を追加して通過。
  `instant.mjs` / `instant_server.mjs` / `personas2 shadowing` 通過。vitest 73 件（`daily.test.ts` 追加）
- テストの保守: 型の練習で作った Lv1 の問題（transform / situation）が混ざると最初のお題の見出しが「Japanese → English」ではなくなり、
  3 本の instant スイートが運次第で落ちていた。ラウンドの開始は「Quit round」で待つ。`instant.mjs` の「AI で 10 問作る」は
  型・組み合わせのカードにも同じボタンができたので `.first()`、Lv1 の件数は 13 件になったので正規表現を緩めた
- 既存のデータへの影響: 過去のドリル・シャドーイングの分は遡って入らない（試行には秒数はあるが日付の付け直しはしない）。今日以降から反映

## 2026-12-27 — iPhone を PC と同じに（話している途中の文字 / 会話の常時オン）

- 要望: 「iPhone 用アプリに機能が足りない。web と比較して同じにして」。画面幅で隠している要素は無く（ナビの形だけ）、差は
  **iPhone Chrome に Web Speech API が無い**ことから来る 2 つ: (1) 話している途中の文字が出ない（PC はブラウザ認識が担当。
  会話・瞬間英作文の回答とリピート・シャドーイングの 3 画面とも）(2) 会話のマイク「自動」が iPhone では「タップして話す」に固定
- (1) `ServerRecognizer` に **途中経過（interim）**: 声が始まって 1 秒後、以後 1.5 秒ごと（12 秒超は 3 秒ごと。`interim.ts` の
  `interimDue`、テスト付き）に `recorder.requestData()` で「ここまでの音声」を取り、`interim=1` で `/api/transcribe` に送る
  （Worker は `beam_size: 1`）。返事は `resultCb({final:'', interim})`。3 画面はもともと `interim` を表示していたので UI の変更なし
  - タイムスライスは使わない（iOS の mp4 を 1 つの完結したファイルのままにするため）。`requestData()` は録音を切らずに
    「ここまで」のデータを吐くだけで、`chunks` を連結すれば先頭にヘッダのある途中までのファイルになる。最終クリップはこれまでと同じ連結
  - 1 本ずつ（送信中は次を出さない）。クリップごとの世代番号で、クリップが終わった後に返った途中経過は捨てる（確定文字を上書きしない）。
    失敗 2 回でそのクリップは諦める（iOS の mp4 の途中ファイルが復号できなくても、確定の経路は無傷）。ミュート中は出さない
  - PC の瞬間英作文は Chrome の live 認識（`liveRec`）が同じ役目なので、`liveRec` があるときは Whisper の途中経過を切る（二重表示を防ぐ）
  - 設定 → 音声入力 →「話している途中から文字を出す」（`liveWords`、既定オン）。文字起こしの回数が増える（5 秒の文で 3 回 + 確定 1 回、
    音声の長さでは約 2.5 倍）ので通信量を抑えたい人向けに切れる
  - 空クリップ（声なし）が返ったときに途中経過の文字が残らないよう、会話は `interim: ''`、シャドーイングは `setHeard(heardRef)` で消す
- (2) 会話の `micMode: 'auto'` は **iPhone でもブラウザ認識のときだけ「タップして話す」**。サーバー認識はマイクのストリームを
  保持したまま無音検出で回るので、iPhone でも PC と同じ常時オン（会話が自動で続く）。設定の説明文も直した
- 実機で確かめること: iPhone Chrome で (a) 会話が自動で続くか（AI の返事のあとマイクが自動で戻る）(b) 話している途中の薄い文字が出るか。
  出なければ mp4 の途中ファイルを Whisper が復号できていない（2 回失敗で黙って諦める設計なので確定の文字は出る）。
  その場合は「設定 → 送った音声の再生ボタン」で確認し、次の手は iOS だけ別の短い録音器で区切って送る方式
- 検証: vitest 76（`interim.test.ts` 追加）、`instant_server.mjs`（iPhone 相当: 途中経過が結果より前に出る）、
  `conv_push_server.mjs`（iPhone UA + Whisper + 自動 → 常時オンで話す → 途中の文字 → 自動送信 → 返事 → マイク復帰。そのあと
  「タップして話す」を明示して従来の流れ）、`conv_noise.mjs` / `instant_live.mjs`（PC は途中経過なし）/ `shadow_voice.mjs` /
  `personas iphone-push`（ブラウザ認識の iPhone は今までどおりタップ）/ `personas2 shadowing` すべて通過。ビルド 852KB / gzip 263KB

## 2026-12-31 — 「音読が合っているのにリピートの ✓ が付かない」（PC）

- 報告のスクリーンショット: Lv1「それはコンベア用の制御盤でした」で 8% / 5.4 秒 / あなた: 「I…」、お手本を 3 回音読しても丸が埋まらない。
  PC（Whisper + Chrome の live 認識の併用）
- 原因は 2 つ重なっていた:
  1. **回答が「I」で切られていた。** Whisper のクリップは 1.0 秒の無音で閉じる。「I … was a control panel」と途中で 1 秒以上ためらうと
     最初のクリップは「I」だけで、サーバー経路は確定文字の 250ms 後に採点していた（続きは次のクリップに入るが、もう結果画面）。
     Chrome 側も「I」を final として返し、2.5 秒の待ちのあと Chrome の文字で採点する経路があった（Whisper がまだクリップを録っている最中でも）
  2. **リピートの判定が PC では Chrome の認識だけ**だった（再生後も Whisper はミュートのまま）。Chrome がその人の声を聞き取れない・
     Google の認識に繋がらないと、何回読んでも 1 つも数えない
- 直し（`Drill.tsx`）:
  - **続きを待つ**: サーバー経路で確定文字が合格していなければ 1.5 秒（`CONTINUE_WAIT_MS`）待ち、その間に次の声が始まったら
    タイマーを止めて次のクリップの文字を足してから採点する（合格していれば今までどおり 250ms）。Whisper がクリップを録音中・送信中
    （`serverState`）のときはタイマーを掛けず、そのクリップの文字で判断する。声なしのクリップが返っても、前に聞いた文字があれば
    ノイズ扱い（お題に戻す）にせず採点する（`revertToCue` / `onClip`）
  - **Chrome の文字で採点するのは Whisper が手を離しているときだけ**: Chrome の final が合格していないときの 2.5 秒待ちは、
    Whisper が録音中・送信中なら最長 12 秒まで 0.4 秒ごとに延ばす（`LIVE_WAIT_MAX_MS`）。Whisper の文字が来ればそちらで採点
  - **リピートは両方のエンジンで数える**: 再生後に Whisper もミュート解除して聞く。同じ発話を両方が報告したら 1 回だけ
    （`REPEAT_DUP_MS` = 2.5 秒以内に相手側が数えていたら捨てる。`lastCounted`）。Chrome が聞き取れなくても Whisper の
    クリップで埋まる（スマホと同じ経路）
- ついでに見つけた採点のバグ（`score.ts`）: 場面問題の必須フレーズが短縮形（`I'm not that`）だと、学習者の文は短縮形を展開してから
  比べるのにフレーズ側は展開していなかったので **お手本どおりに言っても 50%** で不合格になっていた（型で練習の situation 問題全部）。
  フレーズも `expandContractions` してから探す。単体テスト追加
- 検証: `instant_server.mjs` に「最初のクリップが I だけ → 2 秒後に続き → 1 つの答えとして 100%」、`instant_live.mjs` に
  「リピート中に Chrome が無言 → Whisper が 3 回数えて次へ」を追加して通過。`instant.mjs` / `patterns.mjs` 通過（patterns は
  前回の実行で残った pattern:a1 / combo:b10+b8 の問題を冒頭で消してから始めるようにした。残っていると生成の経路を通らず落ちる）。
  vitest 78。ビルド 853KB / gzip 263KB
- 設計メモ: `instant_live` の「Whisper だけで採点」が 15 秒かかる回があった。偽マイクの連続バーストで、合格しない文字 → 1.5 秒待ち →
  次のバーストで取り消し、の繰り返しがノイズの 12 秒バックストップまで続いたもの（上の採点バグで合格しなかったのが引き金）。
  実際の会話では声が切れ目なく 12 秒続くことはないが、合格しない答えを延々と待たないよう、`noiseTimer` の 12 秒で必ず採点する
