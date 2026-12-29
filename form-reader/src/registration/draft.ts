// 登録画面で入力中の内容と、保存する形（FormLayout）の相互変換。足りない入力は、どの枠の何かを日本語で返す。
import { type FieldDefinition, formIdSchema } from "../reader/definition";
import { compact, normalizeCode } from "../reader/field-value";
import type { FormLayout } from "./layout";
import { type Rect, sortByPosition } from "./rect";

/** 記入欄の種類。check は枠にチェックを付ける形、code は離れた一覧の記号（a・b など）を書く形 */
export type DraftFieldType = "text" | "multiline" | "number" | "date" | "check" | "code";

export interface MarkDraft {
  kind: "mark";
  key: string;
  rect: Rect;
  text: string;
}

export interface FieldDraft {
  kind: "field";
  key: string;
  rect: Rect;
  id: string;
  label: string;
  type: DraftFieldType;
  unit: string;
  decimals: number;
  min: string;
  max: string;
  /** 1行に1つの選択肢 */
  options: string;
  /** 選択肢の一覧の場所（code のときだけ使う） */
  optionsRect: Rect | null;
}

export type RegionDraft = MarkDraft | FieldDraft;

export interface FormDraft {
  title: string;
  regions: RegionDraft[];
}

export interface DraftProblem {
  /** 直す必要がある枠。帳票全体の問題なら null */
  key: string | null;
  message: string;
}

export function newMark(key: string, rect: Rect, text: string): MarkDraft {
  return { kind: "mark", key, rect, text };
}

export function newField(key: string, rect: Rect, regions: RegionDraft[]): FieldDraft {
  const used = new Set(regions.map((region) => (region.kind === "field" ? region.id : "")));
  let number = 1;
  while (used.has(`field_${number}`)) number += 1;
  return {
    kind: "field",
    key,
    rect,
    id: `field_${number}`,
    label: "",
    type: "text",
    unit: "",
    decimals: 0,
    min: "",
    max: "",
    options: "",
    optionsRect: null,
  };
}

/** 見分ける条件、記入欄の順に、それぞれ紙を読む順で並べる。記入欄の番号はこの順で付く */
export function sortRegions(regions: RegionDraft[]): RegionDraft[] {
  const of = (kind: RegionDraft["kind"]) => sortByPosition(regions.filter((region) => region.kind === kind), (region) => region.rect);
  return [...of("mark"), ...of("field")];
}

export function draftToLayout(draft: FormDraft): { layout: FormLayout; problems: [] } | { layout: null; problems: DraftProblem[] } {
  const problems: DraftProblem[] = [];
  const regions = sortRegions(draft.regions);
  const marks = regions.filter((region) => region.kind === "mark");
  const fields = regions.filter((region) => region.kind === "field");

  if (draft.title.trim() === "") problems.push({ key: null, message: "帳票の名前を入力してください。" });
  if (marks.length === 0) {
    problems.push({ key: null, message: "見分ける条件を1つ以上囲んでください（題名や様式番号など、必ず印刷されている文字）。" });
  }
  if (fields.length === 0) problems.push({ key: null, message: "記入欄を1つ以上囲んでください。" });
  for (const mark of marks) {
    if (compact(mark.text).length < 2) problems.push({ key: mark.key, message: "印刷されている文字を2文字以上入力してください。" });
  }

  const converted = fields.flatMap((region) => {
    const add = (message: string) => problems.push({ key: region.key, message });
    if (region.label.trim() === "") add("項目の名前を入力してください。");
    if (fields.some((other) => other !== region && other.id === region.id)) add(`JSONでの名前「${region.id}」がほかの項目と重なっています。`);
    if (!/^[a-z][a-z0-9_]*$/.test(region.id)) add("JSONでの名前は、英小文字で始め、英小文字・数字・_ で書いてください。");
    const field = toField(region, add);
    const optionsRect = region.type === "code" && region.optionsRect ? { optionsRect: region.optionsRect } : {};
    return field ? [{ field, rect: region.rect, ...optionsRect }] : [];
  });
  if (problems.length > 0) return { layout: null, problems };
  return {
    layout: {
      title: draft.title.trim(),
      marks: marks.map((mark) => ({ text: mark.text.trim().replace(/\s+/g, " "), rect: mark.rect })),
      fields: converted,
    },
    problems: [],
  };
}

function toField(region: FieldDraft, add: (message: string) => void): FieldDefinition | null {
  const base = { id: region.id, label: region.label.trim() };
  switch (region.type) {
    case "text":
    case "date":
      return { ...base, type: region.type };
    case "multiline":
      return { ...base, type: "text", multiline: true };
    case "number": {
      const [min, max] = [toNumber(region.min), toNumber(region.max)];
      if (Number.isNaN(min) || Number.isNaN(max)) add("範囲は数字で入力してください（決まっていなければ空けておけます）。");
      else if (min !== undefined && max !== undefined && min > max) add("範囲の下限が上限より大きくなっています。");
      const unit = region.unit.trim();
      return {
        ...base,
        type: "number",
        decimals: region.decimals,
        ...(unit && { unit }),
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
      };
    }
    case "check":
    case "code": {
      const options = parseOptions(region.options, region.type === "code");
      if (typeof options === "string") {
        add(options);
        return null;
      }
      return { ...base, type: "choice", options };
    }
  }
}

function toNumber(text: string): number | undefined {
  return text.trim() === "" ? undefined : Number(compact(text));
}

const CODE_LINE = /^[(（]?(?:([①-⑳])|([A-Za-zＡ-Ｚａ-ｚァ-ヶぁ-ん]|[0-9０-９]{1,2})(?=[)）.．、:：\s]))[)）.．、:：\s]*(.+)$/;

/** 1行1つの選択肢を読む。直すところがあれば、その説明を返す */
export function parseOptions(text: string, withCode: boolean): { id: string; label: string; code?: string }[] | string {
  const lines = text.split("\n").map((line) => line.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (lines.length < 2) return "選択肢を2つ以上、1行に1つずつ入力してください。";
  const options = [];
  for (const line of lines) {
    const match = withCode ? line.match(CODE_LINE) : null;
    if (withCode && !match) return `「${line}」は、記号から書いてください（例: a. いつもどおり）。`;
    const label = match ? match[3].trim() : line;
    // JSONに出る値が読んで分かるように、選択肢の文字をそのまま id にする
    options.push({ id: label, label, ...(match && { code: match[1] ?? match[2] }) });
  }
  if (hasDuplicate(options.map((option) => compact(option.label)))) return "同じ選択肢が2つ以上あります。";
  if (withCode && hasDuplicate(options.map((option) => normalizeCode(option.code!)))) return "同じ記号の選択肢が2つ以上あります。";
  return options;
}

const hasDuplicate = (values: string[]) => new Set(values).size !== values.length;

/** 登録済みの内容を、登録画面で直せる形に戻す */
export function layoutToDraft(layout: FormLayout): FormDraft {
  const marks = layout.marks.map((mark, index) => newMark(`mark-${index}`, mark.rect, mark.text));
  const fields = layout.fields.map(({ field, rect, optionsRect }, index): FieldDraft => {
    const draft = { ...newField(`field-${index}`, rect, []), id: field.id, label: field.label, optionsRect: optionsRect ?? null };
    switch (field.type) {
      case "text":
        return { ...draft, type: field.multiline ? "multiline" : "text" };
      case "date":
        return { ...draft, type: "date" };
      case "number":
        return {
          ...draft,
          type: "number",
          unit: field.unit ?? "",
          decimals: field.decimals,
          min: String(field.min ?? ""),
          max: String(field.max ?? ""),
        };
      case "choice":
        return {
          ...draft,
          type: field.options.some((option) => option.code) ? "code" : "check",
          options: field.options.map((option) => (option.code ? `${option.code}. ${option.label}` : option.label)).join("\n"),
        };
    }
  });
  return { title: layout.title, regions: [...marks, ...fields] };
}

export function findFormIdProblem(formId: string): string | null {
  return formIdSchema.safeParse(formId).success ? null : "帳票IDは、英小文字・数字・- で書いてください。";
}
