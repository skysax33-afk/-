// 囲った範囲と意味から、読み取りに使う項目定義と未記入HTMLを作る。
import type { FieldDefinition, FormDefinition, FormRef } from "../reader/definition";
import { formatOption } from "../reader/field-value";
import type { FormLayout } from "./layout";
import type { Rect } from "./rect";

export function buildDefinition(ref: FormRef, layout: FormLayout): FormDefinition {
  return {
    formId: ref.formId,
    version: ref.version,
    title: layout.title,
    marks: layout.marks.map((mark) => mark.text),
    fields: layout.fields.map(({ field }) => field),
  };
}

/** page は見本画像の大きさ。用紙の縦横比だけを使う */
export function buildHtml(ref: FormRef, layout: FormLayout, page: { width: number; height: number }): string {
  const lines = [
    ...layout.marks.map((mark) => `  <p style="${position(mark.rect)}">${escapeHtml(mark.text)}</p>`),
    ...layout.fields.flatMap(({ field, rect, optionsRect }) => fieldHtml(field, rect, optionsRect)),
  ];
  return `<!DOCTYPE html>
<html lang="ja" data-form-id="${escapeHtml(ref.formId)}" data-form-version="${escapeHtml(ref.version)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(layout.title)}</title>
<style>
  main { position: relative; width: 210mm; aspect-ratio: ${page.width} / ${page.height}; font-family: sans-serif; font-size: 10pt; }
  main > * { position: absolute; margin: 0; padding: 0; list-style: none; overflow: hidden; }
  [data-field-id] { border: 1px solid; }
</style>
</head>
<body>
<main>
${lines.join("\n")}
</main>
</body>
</html>
`;
}

function fieldHtml(field: FieldDefinition, rect: Rect, optionsRect?: Rect): string[] {
  const id = escapeHtml(field.id);
  const open = `  <div data-field-id="${id}" aria-label="${escapeHtml(field.label)}" style="${position(rect)}">`;
  if (field.type === "number") return [`${open}${escapeHtml(field.unit ?? "")}</div>`];
  if (field.type !== "choice") return [`${open}</div>`];

  const options = (tag: string) =>
    field.options.map((option) => `<${tag} data-option-id="${escapeHtml(option.id)}">${escapeHtml(formatOption(option))}</${tag}>`);
  // 一覧の場所を囲んでいないときは、記入欄の中に選択肢があるものとして書き出す
  if (!optionsRect) return [`${open}${options("span").join(" ")}</div>`];
  return [`  <ol data-options-for="${id}" style="${position(optionsRect)}">${options("li").join("")}</ol>`, `${open}</div>`];
}

function position(rect: Rect): string {
  const percent = (value: number) => `${Number((value * 100).toFixed(1))}%`;
  return `left:${percent(rect.x)};top:${percent(rect.y)};width:${percent(rect.width)};height:${percent(rect.height)}`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}
