# 紙の帳票の読み取り（試作）

紙の帳票をスマホで撮影し、登録済みの**未記入HTML**を見本として画像対応AIに一緒に渡して、記入内容を項目ごとに読み取ります。担当者が写真と見比べて直し、確認後の値をJSONで受け取れます。

扱う帳票は「通所介護 利用記録」（帳票ID `day-service-record`、版 `1.0`）の1種類です。人物名・事業所名・記録はすべて架空です。

## 起動

Node.js 22.9 以上が必要です。

```bash
cd form-reader
npm install
npm run dev
```

http://localhost:3000 を開きます。設定なしなら**モック**で動き、APIキーは要りません。

1. 「記入済みサンプルで試す」→「この写真を読み取る」
2. 血圧（下）が「要確認」になるので、`78` を入力して「この値で確認済みにする」
3. 「確定する」でJSONが表示され、保存・コピーできます

「印刷用の帳票を開く」で未記入の帳票が開きます。ブラウザの印刷（Ctrl+P）で、A4縦・倍率100%で印刷してください。

本番用のビルドは `npm run build` → `npm start` です。

## モックと実モデルの切り替え

`.env.example` を `.env.local` にコピーして書き換え、サーバーを起動し直します。

| 変数 | 内容 |
|---|---|
| `READER_MODE` | `mock`（既定）: 写真を見ずに固定結果を返す ／ `anthropic`: 実モデルで読み取る |
| `ANTHROPIC_API_KEY` | APIキー。サーバーの中だけで使い、画面には渡しません |
| `READER_MODEL_ID` | モデルID。例: `claude-opus-5-6`（画像入力・JSONスキーマ出力・effort 指定に対応したモデル） |
| `ANTHROPIC_BASE_URL` | 接続先を変えるときだけ設定（省略時は `https://api.anthropic.com`） |
| `READER_TEMPLATE_HTML` | `off` で未記入HTMLを渡さない（比較用の開発時設定。通常は `on`） |

いまの動作は画面上部の帯に出ます。設定不足やAPIのエラーは画面に理由が出て、そのまま再試行できます。

**実際の利用者の記録を送る前に**: 実モデルでは写真が Anthropic に送られます。`claude-opus-5-6` は、Anthropic 側で入出力が30日間保持されることが利用条件です。事業所の個人情報の取り扱いと合うかを先に確認してください。このアプリ自身は写真と読み取り値を保存せず、ログにも出しません（ログに残るのはエラーの種類だけです）。ログイン機能はないので、起動中は同じネットワークの誰でも使えます。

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

```
forms/day-service-record/1.0/
├── form.html            未記入の帳票。印刷用と、AIに渡す見本を兼ねる
├── definition.json      項目定義。画面・プロンプト・検証がすべてこれを参照する
├── mock-response.json   モックの固定結果（AIの返却と同じ形）
└── samples/             記入済みサンプルの写真と正解データ
```

HTMLの記入欄には `data-field-id` と `aria-label`（表示名）を付けます。項目ID・表示名・単位・選択肢・帳票ID・版が項目定義と食い違うと、AIに送る前にエラーで止まります（`npm test` でも検査します）。HTMLは外部のファイルを参照せず、1ファイルで完結させます。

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

帳票の内容を変えたら版を上げ、`forms/<帳票ID>/<新しい版>/` に一式を置きます。画面が使う帳票は `src/server/form-store.ts` の `DEFAULT_FORM` です。

## HTMLの効果を比べる

同じ写真・モデル・項目定義で、未記入HTMLの有無だけを変えて比べます。`READER_MODE=anthropic` の設定が必要です。

```bash
npm run compare                                                  # 記入済みサンプルで比較
npm run compare -- 写真.jpg --expected 正解.json --repeat 3      # 自分で撮った写真で3回ずつ
```

1. 帳票を印刷して記入し、撮影する。撮影画面なら、写真の確認画面の「この写真を端末に保存」で取り出せる
2. `samples/sample-01.expected.json` をコピーし、**紙に実際に書いた内容**に直す（空欄は `null`、選択肢は `id`）
3. 上のコマンドを実行する。項目ごとの表と件数が出る（保存はしない）

| 分類 | 意味 |
|---|---|
| 正解 | 値が一致、または空欄を空欄と読めた |
| 不一致 | 違う値を「読み取れた」とした。確認で見落としやすいので最も重い |
| 空欄の誤認 | 空欄に値を入れた、または記入（0 を含む）を空欄とした |
| 要確認 | 担当者の確認に回した。読めるはずの欄なら手間が増えたことになる |

AIの結果は毎回少し揺れるので、写真は数枚、回数は3回以上で比べてください。1枚・1回につきAPIを2回呼びます。画面で比べるときは `READER_TEMPLATE_HTML=off` で起動し直します。

**撮影ガイドの効果**は別に比べます。同じ記入済みの帳票を、撮影画面の「ガイド枠」を入れた状態と外した状態で撮って保存し、`npm run compare -- ガイドあり.jpg ガイドなし.jpg --expected 正解.json` の「HTMLあり」の列どうしを見比べます。

## PAiBO への引き継ぎ

```
写真・帳票ID・版 ─▶ ①テンプレート取得 ─▶ ②AI入力 ─▶ ③AI呼び出し ─▶ ④検証 ─▶ 検証済みJSON
```

| 段階 | 入力 | 出力 | 場所 |
|---|---|---|---|
| 受付 | `photo`・`formId`・`version`（multipart） | `ReadResult` または `{ error }` | `src/app/api/read/route.ts` |
| ① テンプレート取得 | 帳票ID・版 | `{ definition, html }` | `src/server/form-store.ts` |
| ② AI入力 | 写真・`{ definition, html }` | システムプロンプト、画像＋HTML＋項目定義、返却スキーマ | `src/reader/photo.ts`・`prompt.ts` |
| ③ AI呼び出し | ②の出力 | JSON文字列 | `src/reader/models/` |
| ④ 検証 | JSON文字列・項目定義 | 項目ごとの `read` / `blank` / `needs_review` | `src/reader/validate.ts` |
| 確認後 | `ReadResult`・担当者の修正 | 確定JSON | `src/review/review.ts` |

**渡すもの**

- `src/reader/` — 読み取り処理の本体。画面にも Next.js にも依存しない（使うパッケージは `@anthropic-ai/sdk`・`sharp`・`zod`・`node-html-parser`）
- `forms/day-service-record/1.0/` — 未記入HTML・項目定義・サンプル・正解データ

②〜④は `readForm` 1つで呼べます。HTMLと項目定義は**引数で渡す**ので、PAiBO に固定で持たせたものをそのまま使え、処理の途中で外部のWebを参照しません（通信はAIの接続先だけです）。

```ts
import { formDefinitionSchema } from "./reader/definition";
import { createAnthropicModel } from "./reader/models/anthropic";
import { readForm } from "./reader/read-form";

const result = await readForm({
  photo,                                                     // Uint8Array（JPEG / PNG）
  template: { html, definition: formDefinitionSchema.parse(definitionJson) },
  model: createAnthropicModel({ apiKey, modelId }),
});
```

別のAI基盤を使うなら、`src/reader/models/model.ts` の `FormReadingModel`（`read(input)` がJSON文字列を返す）を実装して `model` に渡します。失敗は `ReadError`（`code` と日本語の `message`）で届きます。

TypeScript を使わない場合は、`npm run -s prompt` でAIに渡す文面とスキーマの全文を出力できます。その場合も、④の検証と同じ判定を受け取り側に用意してください。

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
  "warnings": []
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
```

`form.html` や正解データを変えたら、`npm run make-sample` で記入済みサンプルの写真を作り直します。

## 今回の範囲に入れていないもの

帳票の自動判別、複数ページ、台形補正、複数選択の項目、ログイン、DB、帳票の管理画面。
