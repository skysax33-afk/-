import assert from "node:assert/strict";
import { test } from "node:test";
import { validateModelOutput } from "../src/reader/validate";
import { loadMockResponse } from "../src/server/form-store";
import { loadDefaultTemplate, loadExpected } from "./helpers";

const { definition } = await loadDefaultTemplate();
const mock = JSON.parse(await loadMockResponse(definition.formId, definition.version)) as {
  fields: Record<string, unknown>[];
};

/** モックの返却のうち1項目だけを差し替えて検証し、その項目の結果を返す */
function readingOf(id: string, change: Record<string, unknown>) {
  const fields = mock.fields.map((field) => (field.field_id === id ? { ...field, ...change } : field));
  return validateModelOutput(definition, JSON.stringify({ fields })).fields.find((field) => field.id === id)!;
}

function assertNeedsReview(id: string, change: Record<string, unknown>, rawText: string | null, reason: RegExp) {
  const reading = readingOf(id, change);
  assert.equal(reading.status, "needs_review", `${id} ${JSON.stringify(change)}`);
  assert.equal(reading.value, null);
  assert.equal(reading.rawText, rawText);
  assert.match(reading.reason!, reason);
}

test("モックの返却: 要確認は血圧（下）だけで、ほかは正解データと一致し、0 と空欄を区別する", async () => {
  const { fields, warnings } = validateModelOutput(definition, JSON.stringify(mock));
  const expected = await loadExpected();
  assert.deepEqual(warnings, []);
  assert.deepEqual(fields.map((f) => f.id), definition.fields.map((f) => f.id));
  assert.deepEqual(fields.filter((f) => f.status === "needs_review").map((f) => f.id), ["blood_pressure_diastolic"]);
  for (const field of fields) {
    if (field.status !== "needs_review") assert.equal(field.value, expected[field.id], field.id);
  }
  assert.deepEqual(fields.find((f) => f.id === "meal_side"), { id: "meal_side", status: "read", rawText: "0", value: 0, reason: null });
  assert.deepEqual(fields.find((f) => f.id === "body_temperature"), { id: "body_temperature", status: "blank", rawText: null, value: null, reason: null });
});

test("数値が文字列でなく数値型で返っても 0 を空欄と取り違えない", () => {
  assert.deepEqual(readingOf("meal_side", { raw_text: 0, value: 0 }).value, 0);
});

test("型・範囲・形式に合わない候補は、文字を残して要確認にする", () => {
  assertNeedsReview("meal_staple", { raw_text: "12", value: "12" }, "12", /0〜10割/);
  assertNeedsReview("usage_date", { raw_text: "2026年2月30日", value: "2026-02-30" }, "2026年2月30日", /存在しない/);
  assertNeedsReview("bathing", { raw_text: "中止", value: "cancelled" }, "中止", /選択肢/);
  assertNeedsReview("meal_staple", { value: { n: 8 } }, "8", /型/);
  assertNeedsReview("meal_staple", { status: "ok" }, "8", /状態/);
});

test("読み取った文字と値が食い違う、または文字がない候補は要確認にする", () => {
  assertNeedsReview("blood_pressure_systolic", { raw_text: "123", value: "128" }, "123", /一致しません/);
  assertNeedsReview("usage_date", { raw_text: "2026年11月1日", value: "2026-12-01" }, "2026年11月1日", /一致しません/);
  assertNeedsReview("user_name", { raw_text: "見木 花子", value: "見本 花子" }, "見木 花子", /一致しません/);
  assertNeedsReview("bathing", { raw_text: "実施", value: "not_done" }, "実施", /一致しません/);
  assertNeedsReview("body_temperature", { status: "read", raw_text: "", value: "36.5" }, "36.5", /文字が返されていません/);
  assertNeedsReview("body_temperature", { status: "blank", raw_text: "36", value: "" }, "36", /空欄/);
});

test("チェック式の選択肢: 複数チェックは要確認、空の枠は数えない", () => {
  assertNeedsReview("bathing", { raw_text: "実施、未実施", value: "done" }, "実施、未実施", /複数/);
  assert.equal(readingOf("bathing", { raw_text: "□実施 ☑未実施", value: "not_done" }).value, "not_done");
  assert.equal(readingOf("bathing", { raw_text: "☑", value: "done" }).value, "done");
});

test("別の記入欄に記号を書く選択肢: 記号から選択肢に変換し、決められなければ要確認にする", () => {
  for (const raw of ["c", "Ｃ", "(c)", "c.", "c. 食欲や活気がいつもより少なかった"]) {
    assert.equal(readingOf("condition", { raw_text: raw, value: "low_energy" }).value, "low_energy", raw);
  }
  assert.equal(readingOf("condition", { raw_text: "b", value: "b" }).value, "tired");
  assert.equal(readingOf("condition", { status: "blank", raw_text: "", value: "" }).status, "blank");
  assertNeedsReview("condition", { raw_text: "b、c", value: "tired" }, "b、c", /2つ以上/);
  assertNeedsReview("condition", { raw_text: "e", value: "low_energy" }, "e", /a・b・c・d/);
  assertNeedsReview("condition", { raw_text: "c4", value: "low_energy" }, "c4", /a・b・c・d/);
  assertNeedsReview("condition", { raw_text: "a", value: "low_energy" }, "a", /一致しません/);
});

test("足りない項目・重複・知らない項目", () => {
  const without = mock.fields.filter((field) => field.field_id !== "notes");
  const missing = validateModelOutput(definition, JSON.stringify({ fields: without }));
  assert.equal(missing.fields.length, definition.fields.length);
  assert.match(missing.fields.at(-1)!.reason!, /ありませんでした/);

  const extra = [...mock.fields, { ...mock.fields[0], raw_text: "2026年1月1日" }, { field_id: "pulse", status: "read", raw_text: "70", value: "70" }];
  const result = validateModelOutput(definition, JSON.stringify({ fields: extra }));
  assert.equal(result.fields[0].status, "needs_review");
  assert.equal(result.fields[0].rawText, "2026年12月1日 / 2026年1月1日");
  assert.equal(result.warnings.length, 1);
});

test("返却全体が使えないときはエラーにする", () => {
  for (const output of ["読めませんでした", "[]", "{}", '{"fields":[]}', '{"fields":[{"field_id":"pulse"}]}']) {
    assert.throws(() => validateModelOutput(definition, output), { code: "AI_RESPONSE_INVALID" }, output);
  }
});
