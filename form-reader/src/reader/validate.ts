// AIが返したJSONを項目ごとに検証する。疑わしい候補は値を確定させず、読めた文字を残して「要確認」にする。
import type { ChoiceOption, FieldDefinition, FormDefinition } from "./definition";
import { ReadError } from "./errors";
import { compact, normalizeCode, parseFieldValue } from "./field-value";
import type { FieldReading } from "./types";

type Candidate = Record<string, unknown>;

export function validateModelOutput(
  definition: FormDefinition,
  outputText: string,
): { fields: FieldReading[]; warnings: string[] } {
  const candidates = parseRecords(outputText, "fields");
  const knownIds = new Set(definition.fields.map((field) => field.id));
  if (!candidates.some((candidate) => knownIds.has(String(candidate.field_id)))) {
    throw unusable("この帳票の項目が1つも含まれていません");
  }

  const unknownCount = candidates.filter((candidate) => !knownIds.has(String(candidate.field_id))).length;
  const warnings = unknownCount > 0 ? [`項目定義にない項目が${unknownCount}件返されたため、除外しました。`] : [];

  const fields = definition.fields.map((field) => {
    const matches = candidates.filter((candidate) => candidate.field_id === field.id);
    if (matches.length === 0) return needsReview(field, null, "AIの返却にこの項目がありませんでした");
    if (matches.length > 1) {
      const texts = matches.map((match) => asText(match.raw_text) || asText(match.value)).filter(Boolean);
      return needsReview(field, texts.join(" / ") || null, "AIがこの項目を2回以上返しました");
    }
    return validateField(field, matches[0]);
  });
  return { fields, warnings };
}

/** AIが返したJSON（{ [key]: [{…}, …] }）から、一覧を取り出す */
export function parseRecords(outputText: string, key: string): Record<string, unknown>[] {
  let output: unknown;
  try {
    output = JSON.parse(outputText);
  } catch {
    throw unusable("JSONとして読めません");
  }
  const records = isObject(output) ? output[key] : undefined;
  if (!Array.isArray(records)) throw unusable(`一覧（${key}）がありません`);
  return records.filter(isObject);
}

function validateField(field: FieldDefinition, candidate: Candidate): FieldReading {
  const raw = asText(candidate.raw_text);
  const value = asText(candidate.value);
  const seen = raw || value || null;

  if (raw === null || value === null) return needsReview(field, seen, "返された値の型が正しくありません");
  switch (candidate.status) {
    case "needs_review":
      return needsReview(field, seen, asText(candidate.reason) || "読み取りに自信がないため確認が必要です");
    case "blank":
      if (seen) return needsReview(field, seen, "空欄と判断されましたが、文字も返されています");
      return { id: field.id, status: "blank", rawText: null, value: null, reason: null };
    case "read":
      break;
    default:
      return needsReview(field, seen, "読み取りの状態を判別できません");
  }

  if (!raw) return needsReview(field, seen, "写真から読み取った文字が返されていません");
  if (field.type === "choice") return validateChoice(field, raw, value);

  const parsed = parseFieldValue(field, value || raw);
  if (!parsed.ok) return needsReview(field, raw, parsed.reason);
  if (!agrees(field, raw, parsed.value)) return needsReview(field, raw, mismatch(value));
  return { id: field.id, status: "read", rawText: raw, value: parsed.value, reason: null };
}

function validateChoice(
  field: Extract<FieldDefinition, { type: "choice" }>,
  raw: string,
  value: string,
): FieldReading {
  const hasCodes = field.options.some((option) => option.code);
  const { ids, rest } = findOptions(field.options, raw);
  if (ids.length > 1) {
    return needsReview(field, raw, hasCodes ? "記号が2つ以上書かれています" : "複数の選択肢にチェックがあります");
  }
  // 記号を書く項目では、書かれた記号そのものが根拠になる。一覧にない記号や余分な文字があれば確定しない
  if (hasCodes && (ids.length === 0 || rest !== "")) {
    return needsReview(field, raw, `選択肢の記号（${field.options.map((o) => o.code).join("・")}）として読めません`);
  }
  const parsed = parseFieldValue(field, value || raw);
  if (!parsed.ok) return needsReview(field, raw, parsed.reason);
  if (ids.length === 1 && ids[0] !== parsed.value) return needsReview(field, raw, mismatch(value));
  return { id: field.id, status: "read", rawText: raw, value: parsed.value, reason: null };
}

function mismatch(value: string): string {
  return `読み取った文字と、整えた値「${value}」が一致しません`;
}

/** 整えた値が、読み取った文字から確かめられるか。AIが値だけを補ったり直したりした場合に気付くため。 */
function agrees(field: FieldDefinition, raw: string, value: string | number): boolean {
  if (field.type === "text") return compact(raw) === compact(String(value));
  const fromRaw = parseFieldValue(field, raw);
  return fromRaw.ok && fromRaw.value === value;
}

/**
 * 読み取った文字に含まれる選択肢の id と、選択肢でも記号類でもない残りの文字を返す。
 * 「☑実施 □未実施」のように枠ごと書き写された場合、空の枠の選択肢は数えない。
 */
function findOptions(options: ChoiceOption[], raw: string): { ids: string[]; rest: string } {
  let rest = normalizeCode(raw);
  const labels = byLength(options.map((option) => ({ id: option.id, text: normalizeCode(option.label) })));
  const codes = byLength(options.flatMap((option) => (option.code ? [{ id: option.id, text: normalizeCode(option.code) }] : [])));
  for (const { text } of labels) rest = rest.replaceAll(`□${text}`, "").replaceAll(`☐${text}`, "");
  const ids = new Set<string>();
  for (const { id, text } of [...labels, ...codes]) {
    if (!rest.includes(text)) continue;
    ids.add(id);
    rest = rest.replaceAll(text, " ");
  }
  return { ids: [...ids], rest: rest.replace(/[\s\p{P}\p{S}]/gu, "") };
}

/** 「未実施」が「実施」に、「10」が「1」に一致しないよう、長いものから順に調べる */
function byLength<T extends { text: string }>(items: T[]): T[] {
  return items.sort((a, b) => b.text.length - a.text.length);
}

function needsReview(field: FieldDefinition, rawText: string | null, reason: string): FieldReading {
  return { id: field.id, status: "needs_review", rawText, value: null, reason };
}

/** 文字列・数値は文字に、値なしは空文字に、それ以外の型は null にする（数値の 0 は "0"） */
function asText(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  return typeof value === "number" ? String(value) : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unusable(detail: string): ReadError {
  return new ReadError(
    "AI_RESPONSE_INVALID",
    "AIの返却を読み取り結果として使えませんでした。もう一度読み取るか、写真を撮り直してください。",
    detail,
  );
}
