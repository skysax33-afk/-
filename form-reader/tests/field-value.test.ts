import assert from "node:assert/strict";
import { test } from "node:test";
import type { FieldDefinition } from "../src/reader/definition";
import { parseFieldValue } from "../src/reader/field-value";
import { loadDefaultTemplate } from "./helpers";

const { definition } = await loadDefaultTemplate();
const field = (id: string): FieldDefinition => definition.fields.find((f) => f.id === id)!;

function check(id: string, text: string, expected: string | number | null) {
  const parsed = parseFieldValue(field(id), text);
  assert.equal(parsed.ok ? parsed.value : null, expected, `${id}: ${text}`);
}

test("日付: 書き方の違いを YYYY-MM-DD に整え、存在しない日付は通さない", () => {
  check("usage_date", "2026年12月1日", "2026-12-01");
  check("usage_date", "２０２６／１２／０１", "2026-12-01");
  check("usage_date", "2028-02-29", "2028-02-29");
  check("usage_date", "2026-02-29", null);
  check("usage_date", "2026-13-01", null);
  check("usage_date", "12月1日", null);
});

test("数値: 0 は有効な値。単位・全角は整え、範囲外・桁違いは通さない", () => {
  check("meal_side", "0", 0);
  check("meal_side", "０割", 0);
  check("meal_side", "10", 10);
  check("meal_side", "11", null);
  check("meal_side", "-1", null);
  check("meal_side", "7.5", null);
  check("meal_side", "", null);
  check("body_temperature", "36.5℃", 36.5);
  check("body_temperature", "36.55", null);
  check("body_temperature", "365", null);
  check("blood_pressure_diastolic", "7?", null);
});

test("選択肢: id・表示名・記号のどれからでも id に整える", () => {
  check("bathing", "not_done", "not_done");
  check("bathing", "未実施", "not_done");
  check("bathing", "実施", "done");
  check("bathing", "中止", null);
  check("condition", "c", "low_energy");
  check("condition", "Ｃ", "low_energy");
  check("condition", "e", null);
});
