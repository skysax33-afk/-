# 紙の帳票の読み取り（試作）

紙の帳票をスマホで撮影し、登録済みの**未記入の見本**を画像対応AIに一緒に渡して、記入内容を項目ごとに読み取ります。担当者が写真と見比べて直し、確認後の値をJSONで受け取れます。

帳票は、手元の**PDFや写真の上で記入欄を囲み、意味を付ける**だけで登録できます。どの帳票かは、印刷されている題名や様式番号から自動で見分けます。

最初から入っている帳票は「通所介護 利用記録」（帳票ID `day-service-record`、版 `1.0`）です。人物名・事業所名・記録はすべて架空です。

## 起動

Node.js 22.13 以上が必要です。

```bash
cd form-reader
npm install
npm run dev
```

http://localhost:3000 を開きます。設定なしなら**モック**で動き、APIキーは要りません。

1. 「記入済みサンプルで試す」→「この写真を読み取る」
2. 血圧（下）が「要確認」になるので、`78` を入力して「この値で確認済みにする」
3. 「確定する」でJSONが表示され、保存・コピーできます

「未記入の帳票を開く」で印刷用の帳票が開きます。ブラウザの印刷（Ctrl+P）で、A4縦・倍率100%で印刷してください。

本番用のビルドは `npm run build` → `npm start` です。

## 帳票を登録する

最初の画面の「PDF・写真から帳票を登録する」から進みます。囲む作業は、画面の広いPCが向いています（スマホでもできます）。

1. **見本を選ぶ** — 未記入のPDF・JPEG・PNG。PDFが複数ページなら、帳票のページを選ぶ
2. **見分ける条件を囲む** — 題名・様式番号・事業所名など、その帳票に必ず印刷されている文字
3. **記入欄を囲む** — 1か所ずつ囲み、項目の名前と、書かれる内容（文字・文章・数値・日付・チェック欄・記号を書く欄）を選ぶ
4. 「この帳票を登録する」

- 文字の入ったPDFなら、囲んだ範囲の文字が条件や選択肢に自動で入ります。写真やスキャンしただけのPDFでは、手で入力します
- 選択肢が a.〜d. と別の場所に並ぶ帳票は、記入欄を「記号を書く欄」にして「選択肢の一覧も囲む」で一覧を囲みます
- 囲んだ枠は、一度押すと動かしたり、角で大きさを変えたりできます（矢印キーで移動、Shift＋矢印キーで大きさ）
- 「直す」で保存すると版が上がり（1.0 → 1.1）、読み取りには最新の版を使います。前の版のファイルは残ります

**見本には、実在の人の記入がないものを使ってください。** 見本の画像はこのPCの `forms/` に保存され、読み取りのたびにAIへも送られます。`forms/` は git の管理対象なので、公開したくない帳票はコミットしないか、`READER_FORMS_DIR` で別のフォルダーに保存してください。

### どの帳票かの見分け方

写真を読み取るとき、先に「登録済みの条件の文字が、この写真に印刷されているか」をAIに確かめさせ、見えた文字を書き写させます。その文字と条件をプログラムが照らし合わせ、**条件がすべて合った帳票**に絞ります。

| 結果 | 動き |
|---|---|
| 1つに絞れた | そのまま読み取る |
| 2つ以上に合う | 条件に含まれる関係（「利用記録」と「通所介護 利用記録」）なら詳しいほうを採る。それ以外は人が選ぶ |
| どれにも合わない | 合った条件・見つからない条件を見て、人が選ぶ |

見分けが違っていたら、確認画面の「違う帳票として読み直す」で選び直せます。条件がまったく同じ帳票は、登録するときに止めます。写真1枚につきAIを2回（見分けと読み取り）呼びます。モックは写真を見ないので、帳票が2つ以上あるときは人が選びます。

## モックと実モデルの切り替え

`.env.example` を `.env.local` にコピーして書き換え、サーバーを起動し直します。

| 変数 | 内容 |
|---|---|
| `READER_MODE` | `mock`（既定）: 写真を見ずに固定結果を返す ／ `claude-code`: ログイン中の Claude アカウントの使用量で、実モデルに読み取らせる（動作確認用） ／ `anthropic`: Anthropic API で、実モデルに読み取らせる |
| `READER_MODEL_ID` | モデルID。例: `claude-opus-5-6`（画像入力・JSONスキーマ出力・effort 指定に対応したモデル） |
| `READER_CLAUDE_PATH` | `claude-code` で `claude` コマンドが見つからないときだけ、実行ファイルの場所を設定 |
| `ANTHROPIC_API_KEY` | `anthropic` で使うAPIキー。サーバーの中だけで使い、画面には渡しません |
| `ANTHROPIC_BASE_URL` | 接続先を変えるときだけ設定（省略時は `https://api.anthropic.com`） |
| `READER_FORMS_DIR` | 登録した帳票の保存先（省略時は `forms`） |
| `READER_TEMPLATE_HTML` | `off` で見本（未記入HTMLと見本画像）を渡さない（比較用の開発時設定。通常は `on`） |

いまの動作は画面上部の帯に出ます。設定不足やAPIのエラーは画面に理由が出て、そのまま再試行できます。

**実際の利用者の記録を送る前に**: 実モデルでは写真が Anthropic に送られます。`claude-opus-5-6` は、Anthropic 側で入出力が30日間保持されることが利用条件です。事業所の個人情報の取り扱いと合うかを先に確認してください。このアプリ自身は写真と読み取り値を保存せず、ログにも出しません（ログに残るのはエラーの種類だけです）。ログイン機能はないので、起動中は同じネットワークの誰でも、読み取りと帳票の登録・削除ができます（`claude-code` の読み取りだけは、起動したPCに限ります）。

### アカウントの使用量で試す（`claude-code`）

APIキーなしで実モデルを試せます。アプリが写真を、PCに入っている [Claude Code](https://code.claude.com/docs/en/setup) に渡して読み取らせます。Claude Code を使えるプラン（Pro・Max など）が必要です。

1. Claude Code を入れる（Windows の PowerShell）: `irm https://claude.ai/install.ps1 | iex`
2. 新しいターミナルで `claude` を開き、ブラウザの案内に沿って Claude のアカウントでログインする
3. `.env.local` に `READER_MODE=claude-code` と `READER_MODEL_ID=claude-opus-5-6` を書き、`npm run dev` を起動し直す
4. **起動したPCのブラウザで** http://localhost:3000 を開く

- **自分の動作確認だけに使ってください。** ほかの人に使ってもらうときは `anthropic` にします（[利用条件](https://code.claude.com/docs/en/legal-and-compliance)で、アプリの利用者の分を個人のプランで処理することは認められていません）。そのため、スマホなどほかの端末からの読み取りは断ります。スマホで撮った写真は、PCに移して「画像を選ぶ」で開きます
- **実際の利用者の記録は送らないでください。** 個人向けプランでは、[プライバシー設定](https://claude.ai/settings/data-privacy-controls)で許可していると、送った内容がモデルの学習に使われ、最長5年保管されます
- `ANTHROPIC_API_KEY` を設定したままでも、API料金はかかりません（Claude Code に渡しません）。Claude Code が API の契約でログインされているときは、理由を出して止まります
- 写真と読み取り値は、Claude Code の会話の履歴に残しません。ファイル操作やコマンドの実行もさせません

### トークン使用量を見る

実モデルで読み取ると、画面上部に「トークン使用量」が出ます。押すと、見分け・読み取りごとの入力と出力、画面を開いてからの合計が見られます。`claude-code` では、アカウントの使用枠（5時間・1週間）を何%使ったかも出ます。

目安は、写真1枚（見分け＋読み取り）で約2万トークンです。失敗した読み取りの分は含みません。正確な消費量は、`claude-code` なら Claude Code の `/usage`、`anthropic` なら [Claude Console](https://platform.claude.com/) で確かめてください。

## claude.ai のページとして試す（`web/`）

PCの準備もAPIキーもなしで試すための版です。画面と読み取りの処理は同じものを使い、サーバーの役目だけをページの中のもの（`web/`）に差し替えます。写真は、ページを開いている人の Claude が読み取り、使用量もその人のアカウントの分になります。

```bash
npm run web:build    # web/dist/ に、ページとして置くファイル一式を作る
npm run test:web     # ブラウザでの通し確認（AIの返事は偽物）
```

`web/dist/` の中身をアーティファクトとして置き、次の機能を宣言します。

```json
{ "sample": { "images": true }, "db": { "rules": [{ "path": "forms", "read": "view", "write": "admin" }] }, "assets": {}, "downloads": true }
```

| | PCで動かす版 | claude.ai のページ |
|---|---|---|
| 写真を読むAI | モック・API・Claude Code | ページを開いた人の Claude |
| 登録した帳票 | `forms/` フォルダー | ページの保存場所。**共有した相手にも見える**。登録・修正・削除は持ち主と編集者だけ |
| 写真と読み取り値 | 保存しない | 保存しない |
| トークン使用量 | 画面に出る（`claude-code`） | 出ない（ページには知らされない）。claude.ai の「設定」の「使用量」で見る |
| 撮影 | ガイド枠つきの撮影画面 | スマホの標準カメラ。PCでは画像を選ぶ |
| 未記入の帳票 | 開いて印刷 | 画像として保存して印刷 |

- 画像は1枚ずつ約120万画素に縮められ、1回に4枚までです。細かい記入が読めるように、写真全体に加えて、横長の帯に切り分けたものも渡します
- 登録した帳票は最新の版だけを残します
- 試用のための版です。実在の人の記録は使わないでください

## スマホで確認する

ブラウザのカメラは **HTTPS か localhost** でしか使えません。PCとスマホを同じWi-Fiにつなぎ、次のどれかで開きます。

| 方法 | 手順 | カメラとガイド枠 |
|---|---|---|
| HTTPS で開く | `npm run dev:phone` で起動し、スマホで `https://<PCのIPアドレス>:3000` を開く。自己署名の証明書なので、警告が出たら詳細から進む | 使える |
| Android をUSBでつなぐ | `npm run dev` で起動し、PCの Chrome で `chrome://inspect` → Port forwarding に `3000` → `localhost:3000` を追加。スマホで `http://localhost:3000` を開く | 使える |
| 画像を選ぶ | `npm run dev` で起動し、スマホで `http://<PCのIPアドレス>:3000` を開いて「画像を選ぶ」。標準カメラで撮った写真か、保存済みの写真を使う | 使えない（撮影はスマホの標準カメラ） |

PCのIPアドレスは `ipconfig`（Mac は `ipconfig getifaddr en0`）で調べます。つながらないときは、PCのファイアウォールで Node.js の受信を許可してください。`dev:phone` は初回に証明書を作るため、PCで許可を求められることがあります。

写真は JPEG・PNG、15MB まで。スマホの回転情報はサーバーで反映し、位置情報などのメタデータはAIに送る前に取り除きます。

## 帳票テンプレート

帳票は `forms/<帳票ID>/<版>/` に1つずつ入ります。登録画面で作っても、HTMLを手で書いても、読み取りに使う形は同じです。

```
forms/form-20261201-090000/1.0/     登録画面で作った帳票
├── layout.json          囲んだ範囲と意味。「直す」はこれを開く
├── blank.jpg            未記入の見本
├── guide.jpg            見本に記入欄の番号付きの枠を描いたもの。AIに渡す
├── form.html            囲んだ範囲をHTMLに書き出したもの。AIに渡す
└── definition.json      項目定義。画面・プロンプト・検証がすべてこれを参照する

forms/day-service-record/1.0/       HTMLを手で書いた帳票
├── form.html            未記入の帳票。印刷用と、AIに渡す見本を兼ねる
├── definition.json      項目定義
├── mock-response.json   モックの固定結果（なければ全項目が要確認になる）
└── samples/             記入済みサンプルの写真と正解データ
```

`guide.jpg`・`form.html`・`definition.json` は `layout.json` から作られるので、登録画面で作った帳票は画面から直してください。

項目定義の `marks` が見分ける条件です。省略した帳票は自動では選ばれず、読み取るときに人が選びます。

### HTMLを手で書く場合

HTMLの記入欄には `data-field-id` と `aria-label`（表示名）を付けます。項目ID・表示名・単位・選択肢・見分ける条件・帳票ID・版が項目定義と食い違うと、AIに送る前にエラーで止まります（`npm test` でも検査します）。HTMLは外部のファイルを参照せず、1ファイルで完結させます。

項目の型は `date`・`text`・`number`（単位・小数桁数・範囲）・`choice` です。`choice` は2つの形に対応しています。

**チェック欄の形** — 選択肢が記入欄の中にある（例: 入浴）

```html
<td data-field-id="bathing" aria-label="入浴">
  <span data-option-id="done">□実施</span> <span data-option-id="not_done">□未実施</span>
</td>
```

**一覧と記入欄が離れた形** — 選択肢が a.〜d. と並び、別の欄に記号を書く（例: 本日の様子）。一覧側の `data-options-for` で、答えを書く欄の項目IDを示します。一覧はページのどこにあっても構いません。

```html
<ol data-options-for="condition">
  <li data-option-id="as_usual">a. いつもどおり過ごせた</li>
  <li data-option-id="tired">b. 疲れやすく、休憩が多かった</li>
</ol>
…
<td data-field-id="condition" aria-label="本日の様子"></td>
```

項目定義では、選択肢に記号 `code` を付けます。記号は a・ア・1 など何でもよく、全角・半角、大文字・小文字の違いは吸収します。

```json
{ "id": "condition", "label": "本日の様子", "type": "choice",
  "options": [ { "id": "as_usual", "code": "a", "label": "いつもどおり過ごせた" },
               { "id": "tired", "code": "b", "label": "疲れやすく、休憩が多かった" } ] }
```

どちらも**1つだけ選ぶ**項目です。2つ以上のチェックや記号、一覧にない記号は「要確認」になります。

帳票の内容を変えたら版を上げ、`forms/<帳票ID>/<新しい版>/` に一式を置きます。最新の版が自動で使われます。

## 見本（HTML）の効果を比べる

同じ写真・モデル・項目定義で、未記入HTMLの有無だけを変えて比べます。登録画面で作った帳票では、HTMLと見本画像の両方の有無を比べます。`READER_MODE` を `claude-code` か `anthropic` にしておきます。トークン数も並ぶので、見本を渡す分の増え方も分かります。

```bash
npm run compare                                                  # 記入済みサンプルで比較
npm run compare -- 写真.jpg --expected 正解.json --repeat 3      # 自分で撮った写真で3回ずつ
```

1. 帳票を印刷して記入し、撮影する。撮影画面なら、写真の確認画面の「この写真を端末に保存」で取り出せる
2. `samples/sample-01.expected.json` をコピーし、帳票ID・版と、**紙に実際に書いた内容**に直す（空欄は `null`、選択肢は `id`。登録画面で作った帳票では、選択肢の文字がそのまま `id`）
3. 上のコマンドを実行する。項目ごとの表と件数が出る（保存はしない）

| 分類 | 意味 |
|---|---|
| 正解 | 値が一致、または空欄を空欄と読めた |
| 不一致 | 違う値を「読み取れた」とした。確認で見落としやすいので最も重い |
| 空欄の誤認 | 空欄に値を入れた、または記入（0 を含む）を空欄とした |
| 要確認 | 担当者の確認に回した。読めるはずの欄なら手間が増えたことになる |

AIの結果は毎回少し揺れるので、写真は数枚、回数は3回以上で比べてください。1枚・1回につきAIを2回呼びます。画面で比べるときは `READER_TEMPLATE_HTML=off` で起動し直します。

**撮影ガイドの効果**は別に比べます。同じ記入済みの帳票を、撮影画面の「ガイド枠」を入れた状態と外した状態で撮って保存し、`npm run compare -- ガイドあり.jpg ガイドなし.jpg --expected 正解.json` の「HTMLあり」の列どうしを見比べます。

## PAiBO への引き継ぎ

```
写真 ─▶ ⓪見分け ─▶ 帳票ID・版 ─▶ ①テンプレート取得 ─▶ ②AI入力 ─▶ ③AI呼び出し ─▶ ④検証 ─▶ 検証済みJSON
```

| 段階 | 入力 | 出力 | 場所 |
|---|---|---|---|
| ⓪ 見分け | `photo`（multipart） | `IdentifyResult` または `{ error }` | `src/app/api/identify/route.ts`・`src/reader/identify.ts` |
| 受付 | `photo`・`formId`・`version`（multipart） | `{ result: ReadResult, definition }` または `{ error }` | `src/app/api/read/route.ts` |
| ① テンプレート取得 | 帳票ID・版 | `{ definition, html, guideImage? }` | `src/server/form-store.ts` |
| ② AI入力 | 写真・`{ definition, html, guideImage? }` | システムプロンプト、画像＋見本＋項目定義、返却スキーマ | `src/reader/photo.ts`・`prompt.ts` |
| ③ AI呼び出し | ②の出力 | JSON文字列 | `src/reader/models/` |
| ④ 検証 | JSON文字列・項目定義 | 項目ごとの `read` / `blank` / `needs_review` | `src/reader/validate.ts` |
| 確認後 | `ReadResult`・担当者の修正 | 確定JSON | `src/review/review.ts` |

**渡すもの**

- `src/reader/` — 読み取り処理の本体。画面にも Next.js にも依存しない（使うパッケージは `@anthropic-ai/sdk`・`sharp`・`zod`・`node-html-parser`）。`models/claude-code.ts` は動作確認用なので、渡さなくても動く
- `forms/<帳票ID>/<版>/` — 登録した帳票。読み取りに使うのは `definition.json`・`form.html`・`guide.jpg`（登録画面で作った帳票だけ）の3つ

帳票の登録画面はこのアプリに残し、できたフォルダーをPAiBOへ渡す使い方ができます。登録画面も組み込むなら、`src/registration/`（囲んだ範囲からテンプレートを作る処理）と `src/components/register/` も渡します。

②〜④は `readForm` 1つで呼べます。HTMLと項目定義は**引数で渡す**ので、PAiBO に固定で持たせたものをそのまま使え、処理の途中で外部のWebを参照しません（通信はAIの接続先だけです）。

```ts
import { formDefinitionSchema } from "./reader/definition";
import { createAnthropicModel } from "./reader/models/anthropic";
import { readForm } from "./reader/read-form";

const result = await readForm({
  photo,                                                     // Uint8Array（JPEG / PNG）
  template: { html, definition: formDefinitionSchema.parse(definitionJson), guideImage }, // guideImage は guide.jpg。なければ省略
  model: createAnthropicModel({ apiKey, modelId }),
});
```

どの帳票かを先に見分けるときは `identifyForm` を使います。`forms` には、持たせている帳票の項目定義をすべて渡します。

```ts
import { identifyForm } from "./reader/identify";

const { match, candidates, usage } = await identifyForm({ photo, forms: definitions, model });
// match: { formId, version } または null（1つに絞れない）
// candidates: 合った条件（found）と見つからない条件（missing）が付いた帳票の一覧。よく合う順
```

別のAI基盤を使うなら、`src/reader/models/model.ts` の `FormReadingModel`（`read(input)` が、JSON文字列 `text` と使用量 `usage` を返す）を実装して `model` に渡します。失敗は `ReadError`（`code` と日本語の `message`）で届きます。

TypeScript を使わない場合は、`npm run -s prompt` でAIに渡す文面とスキーマの全文を出力できます（帳票の指定は `-- <帳票ID> <版>`、見分けの文面は `-- --identify`）。その場合も、④の検証や、見分けの照らし合わせと同じ判定を受け取り側に用意してください。

**検証済みJSON（`ReadResult`）** — `fields` は項目定義と同じ順・同じ件数です。

```json
{
  "formId": "day-service-record",
  "version": "1.0",
  "reader": { "mode": "anthropic", "modelId": "claude-opus-5-6", "templateHtml": true },
  "fields": [
    { "id": "meal_side", "status": "read", "rawText": "0", "value": 0, "reason": null },
    { "id": "body_temperature", "status": "blank", "rawText": null, "value": null, "reason": null },
    { "id": "blood_pressure_diastolic", "status": "needs_review", "rawText": "7", "value": null, "reason": "1の位がにじんでいて読み取れません" }
  ],
  "warnings": [],
  "usage": { "inputTokens": 11163, "outputTokens": 504 }
}
```

次のどれかに当たる項目は、AIが「読み取れた」と返しても `needs_review` になり、`value` は `null` です。

- 型・範囲・日付の形式・選択肢に合わない
- 読み取った文字（`rawText`）と整えた値が食い違う（AIが値を補ったり直したりした疑い）
- 選択肢が2つ以上選ばれている、記号が一覧にない
- 項目が返ってこない、同じ項目が2回返った

**確定JSON** — 担当者の確認後に画面で得られる形です。

```json
{
  "formId": "day-service-record",
  "version": "1.0",
  "confirmedAt": "2026-12-01T09:00:00.000Z",
  "reader": { "mode": "mock", "modelId": null, "templateHtml": true },
  "values": {
    "usage_date": "2026-12-01", "user_name": "見本 花子", "body_temperature": null,
    "blood_pressure_systolic": 128, "blood_pressure_diastolic": 78, "bathing": "not_done",
    "meal_staple": 8, "meal_side": 0, "condition": "low_energy",
    "notes": "昼食の副食には手をつけず。水分は取れている。"
  },
  "confirmedByPerson": ["blood_pressure_diastolic"]
}
```

## 検証

```bash
npm run typecheck    # 型チェック
npm run lint
npm test             # 読み取り処理・検証・比較スクリプト（外部には送信しない）
npm run build
npm run test:e2e     # ブラウザでの通し確認（build の後に。初回だけ npx playwright install chromium）
npm run test:web     # claude.ai のページ版の通し確認（web:build の後に）
```

`form.html` や正解データを変えたら、`npm run make-sample` で記入済みサンプルの写真を作り直します。

## 今回の範囲に入れていないもの

複数ページの帳票、台形補正、複数選択の項目、記入欄の自動検出（囲む作業の自動化）、ログイン、DB。
