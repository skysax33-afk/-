// 文字列を項目定義に沿った値へ整える。AIの返却の検証と、画面での手動修正の両方で使う。
import type { ChoiceOption, FieldDefinition } from "./definition";

export type FieldValue = string | number;
export type ParsedValue = { ok: true; value: FieldValue } | { ok: false; reason: string };

const fail = (reason: string): ParsedValue => ({ ok: false, reason });
const success = (value: FieldValue): ParsedValue => ({ ok: true, value });

/** 全角・半角の違いと空白を取り除く（比較や数値の解釈に使う） */
export function compact(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, "");
}

export function parseFieldValue(field: FieldDefinition, text: string): ParsedValue {
  if (text.trim() === "") return fail("値が入っていません");
  switch (field.type) {
    case "text":
      return success(text.trim());
    case "date":
      return parseDate(text);
    case "number":
      return parseNumber(field, text);
    case "choice": {
      const wanted = compact(text);
      const option = field.options.find(
        (o) => o.id === wanted || compact(o.label) === wanted || (o.code && normalizeCode(o.code) === normalizeCode(wanted)),
      );
      return option ? success(option.id) : fail(`選択肢（${optionLabels(field)}）にありません`);
    }
  }
}

function parseDate(text: string): ParsedValue {
  const match = compact(text).match(/^(?:西暦)?(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?$/);
  if (!match) return fail("日付は「2026-12-01」の形で入力してください");
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return fail("存在しない日付です");
  return success(date.toISOString().slice(0, 10));
}

function parseNumber(field: Extract<FieldDefinition, { type: "number" }>, text: string): ParsedValue {
  const unit = field.unit ? compact(field.unit) : "";
  let digits = compact(text);
  if (unit && digits.endsWith(unit)) digits = digits.slice(0, -unit.length);
  if (!/^-?\d+(\.\d+)?$/.test(digits)) return fail("数値として読めません");
  const value = Number(digits);
  if (Number(value.toFixed(field.decimals)) !== value) {
    return fail(field.decimals === 0 ? "整数で入力してください" : `小数は${field.decimals}桁までです`);
  }
  const { min = -Infinity, max = Infinity, unit: unitLabel = "" } = field;
  if (value < min || value > max) {
    if (max === Infinity) return fail(`${min}${unitLabel}以上で入力してください`);
    if (min === -Infinity) return fail(`${max}${unitLabel}以下で入力してください`);
    return fail(`${min}〜${max}${unitLabel}の範囲で入力してください`);
  }
  return success(value);
}

function optionLabels(field: Extract<FieldDefinition, { type: "choice" }>): string {
  return field.options.map((o) => o.code ?? o.label).join("・");
}

/** 記号の全角・半角、大文字・小文字の違いをなくす */
export function normalizeCode(code: string): string {
  return compact(code).toLowerCase();
}

export function formatOption(option: ChoiceOption): string {
  return option.code ? `${option.code}. ${option.label}` : option.label;
}

/** 画面表示用。選択肢は表示名（記号付き）、数値は単位付きにする。 */
export function formatFieldValue(field: FieldDefinition, value: FieldValue): string {
  if (field.type === "choice") {
    const option = field.options.find((o) => o.id === value);
    return option ? formatOption(option) : String(value);
  }
  if (field.type === "number" && field.unit) return `${value} ${field.unit}`;
  return String(value);
}
