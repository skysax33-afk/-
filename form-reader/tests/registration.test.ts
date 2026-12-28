import assert from "node:assert/strict";
import { test } from "node:test";
import { findTemplateProblems } from "../src/reader/template";
import { draftToLayout, type FieldDraft, layoutToDraft, newField, newMark, parseOptions, type RegionDraft } from "../src/registration/draft";
import { buildDefinition, buildHtml } from "../src/registration/generate";
import { formLayoutSchema } from "../src/registration/layout";
import { textInRect } from "../src/registration/page-text";
import { moveRect, type Rect, rectBetween, resizeRect, sortByPosition } from "../src/registration/rect";

const rect = (x: number, y: number, width = 0.2, height = 0.05): Rect => ({ x, y, width, height });
const near = (actual: Rect, expected: Rect) => {
  for (const key of ["x", "y", "width", "height"] as const) assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, `${key}: ${actual[key]} ≠ ${expected[key]}`);
};

function field(key: string, position: Rect, change: Partial<FieldDraft>): FieldDraft {
  return { ...newField(key, position, []), id: key, label: key, ...change };
}

const regions: RegionDraft[] = [
  field("notes", rect(0.1, 0.8, 0.8, 0.1), { type: "multiline", label: "連絡 <事項> & \"その他\"" }),
  field("state", rect(0.6, 0.5), { type: "code", options: "a. 変わりなし\n(b) 食欲がない\nｃ） 痛みがある", optionsRect: rect(0.1, 0.5, 0.4, 0.2) }),
  field("pulse", rect(0.6, 0.305), { type: "number", unit: "回/分" }),
  field("temperature", rect(0.1, 0.3), { type: "number", unit: "℃", decimals: 1, min: "30", max: "４５" }),
  field("medicine", rect(0.1, 0.4), { type: "check", options: "済\n\n 未 " }),
  field("visit_date", rect(0.1, 0.2), { type: "date" }),
  newMark("m1", rect(0.1, 0.05), "訪問時  健康観察票"),
  newMark("m2", rect(0.7, 0.02), "https://example.com/yoshiki 様式第7号"),
];

test("囲んだ順番に関係なく紙を読む順に並べ、そのまま読み取りに使えるテンプレートになる", () => {
  const { layout } = draftToLayout({ title: " 健康観察票 ", regions });
  assert.ok(formLayoutSchema.safeParse(layout).success);
  const ref = { formId: "visit", version: "1.0" };
  const definition = buildDefinition(ref, layout!);
  assert.equal(definition.title, "健康観察票");
  assert.deepEqual(definition.marks, ["https://example.com/yoshiki 様式第7号", "訪問時 健康観察票"]);
  assert.deepEqual(definition.fields, [
    { id: "visit_date", label: "visit_date", type: "date" },
    { id: "temperature", label: "temperature", type: "number", decimals: 1, unit: "℃", min: 30, max: 45 },
    { id: "pulse", label: "pulse", type: "number", decimals: 0, unit: "回/分" },
    { id: "medicine", label: "medicine", type: "choice", options: [{ id: "済", label: "済" }, { id: "未", label: "未" }] },
    {
      id: "state",
      label: "state",
      type: "choice",
      options: [
        { id: "変わりなし", label: "変わりなし", code: "a" },
        { id: "食欲がない", label: "食欲がない", code: "b" },
        { id: "痛みがある", label: "痛みがある", code: "ｃ" },
      ],
    },
    { id: "notes", label: "連絡 <事項> & \"その他\"", type: "text", multiline: true },
  ]);

  const html = buildHtml(ref, layout!, { width: 1820, height: 2576 });
  assert.deepEqual(findTemplateProblems({ definition, html }), []);
  assert.match(html, /data-field-id="temperature" aria-label="temperature" style="left:10%;top:30%;width:20%;height:5%">℃</);
  assert.match(html, /<ol data-options-for="state" style="left:10%;top:50%/);
  assert.ok(!html.includes("<事項>"), "入力された文字はHTMLとして解釈されない");
});

test("保存した内容を開き直しても、同じ内容に戻る", () => {
  const { layout } = draftToLayout({ title: "健康観察票", regions });
  const again = draftToLayout(layoutToDraft(layout!));
  assert.deepEqual(again.layout, layout);
});

test("足りない入力を、どの枠かと一緒に伝える", () => {
  const messages = (draft: Parameters<typeof draftToLayout>[0]) =>
    draftToLayout(draft).problems.map((problem) => `${problem.key}: ${problem.message}`).join("\n");
  assert.match(messages({ title: "", regions: [] }), /null: 帳票の名前.*\nnull: 見分ける条件.*\nnull: 記入欄/);
  const broken: RegionDraft[] = [
    newMark("m", rect(0, 0), " 票 "),
    field("a", rect(0, 0.1), { label: " " }),
    field("b", rect(0, 0.2), { id: "a" }),
    field("c", rect(0, 0.3), { id: "体温" }),
    field("d", rect(0, 0.4), { type: "number", min: "多め" }),
    field("e", rect(0, 0.5), { type: "number", min: "10", max: "1" }),
    field("f", rect(0, 0.6), { type: "check", options: "済" }),
    field("g", rect(0, 0.7), { type: "code", options: "いつもどおり\n疲れやすい" }),
  ];
  const text = messages({ title: "票", regions: broken });
  for (const expected of [/m: .*2文字以上/, /a: 項目の名前/, /b: .*重なって/, /c: .*英小文字/, /d: .*数字/, /e: .*下限が上限/, /f: 選択肢を2つ以上/, /g: .*記号から/]) {
    assert.match(text, expected);
  }
  assert.equal(draftToLayout({ title: "票", regions: broken }).layout, null);
});

test("選択肢の記号の書き方の違いを読み分ける", () => {
  const codes = (text: string) => {
    const options = parseOptions(text, true);
    assert.ok(typeof options !== "string", String(options));
    return options.map((option) => [option.code, option.label]);
  };
  assert.deepEqual(codes("1. はい\n2) いいえ\n（3）不明"), [["1", "はい"], ["2", "いいえ"], ["3", "不明"]]);
  assert.deepEqual(codes("ア　良い\nイ、悪い"), [["ア", "良い"], ["イ", "悪い"]]);
  assert.deepEqual(codes("①良い\n② 悪い"), [["①", "良い"], ["②", "悪い"]]);
  assert.match(String(parseOptions("a. 良い\nＡ. 悪い", true)), /同じ記号/);
  assert.match(String(parseOptions("良い\n良 い", false)), /同じ選択肢/);
});

test("枠を動かす・大きさを変えるとき、用紙からはみ出さず、反対の角へも裏返せる", () => {
  near(rectBetween({ x: 0.5, y: 0.6 }, { x: -0.2, y: 0.4 }), rect(0, 0.4, 0.5, 0.2));
  near(moveRect(rect(0.7, 0.1), 0.5, -0.5), rect(0.8, 0));
  near(resizeRect(rect(0.4, 0.4, 0.2, 0.2), "nw", { x: 0.3, y: 0.5 }), rect(0.3, 0.5, 0.3, 0.1));
  near(resizeRect(rect(0.4, 0.4, 0.2, 0.2), "se", { x: 0.2, y: 1.4 }), rect(0.2, 0.4, 0.2, 0.6));
});

test("少しずれて囲んだ同じ行の欄は、左から右に並べる", () => {
  const boxes = [rect(0.6, 0.29), rect(0.1, 0.3), rect(0.1, 0.36), rect(0.35, 0.31)];
  assert.deepEqual(sortByPosition(boxes, (box) => box).map((box) => boxes.indexOf(box)), [1, 3, 0, 2]);
});

test("PDFの文字から、囲んだ範囲に入る分だけを行ごとに取り出す", () => {
  const texts = [
    { text: "b. 食欲がない", rect: rect(0.1, 0.13, 0.16, 0.02) },
    { text: "a. 変わりなし", rect: rect(0.1, 0.1, 0.16, 0.02) },
    { text: "訪問時", rect: rect(0.1, 0.02, 0.06, 0.02) },
    { text: "健康観察票", rect: rect(0.18, 0.021, 0.1, 0.02) },
    { text: "様式第7号", rect: rect(0.7, 0.02, 0.1, 0.02) },
  ];
  assert.equal(textInRect(texts, rect(0.05, 0.01, 0.4, 0.04)), "訪問時 健康観察票");
  assert.equal(textInRect(texts, rect(0.05, 0.09, 0.4, 0.08)), "a. 変わりなし\nb. 食欲がない");
  assert.equal(textInRect(texts, rect(0.76, 0.01, 0.2, 0.04)), "7号", "行の途中から囲む");
  assert.equal(textInRect(texts, rect(0.5, 0.5)), "");
});
