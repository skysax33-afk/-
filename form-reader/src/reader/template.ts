// 帳票テンプレートの検査。HTML上の項目IDと項目定義が食い違ったまま読み取りに使われるのを防ぐ。
import { parse, type HTMLElement } from "node-html-parser";
import { compact, normalizeCode } from "./field-value";
import type { FormTemplate } from "./definition";
import { ReadError } from "./errors";

/** 食い違いを日本語の一覧で返す。空配列なら問題なし。 */
export function findTemplateProblems({ definition, html }: FormTemplate): string[] {
  const problems: string[] = [];
  const root = parse(html, { comment: false });
  const textOf = (element: HTMLElement) => compact(element.textContent);

  const htmlRoot = root.querySelector("html");
  const htmlFormId = htmlRoot?.getAttribute("data-form-id");
  const htmlVersion = htmlRoot?.getAttribute("data-form-version");
  if (htmlFormId !== definition.formId || htmlVersion !== definition.version) {
    problems.push(
      `HTMLの帳票ID・版（${htmlFormId} / ${htmlVersion}）が項目定義（${definition.formId} / ${definition.version}）と違います`,
    );
  }

  // 印刷された文字としてのURLは参照ではないので、属性とスタイルだけを見る
  const references = [
    ...root.querySelectorAll("*").map((element) => element.rawAttrs),
    ...root.querySelectorAll("style").map((style) => style.textContent),
  ];
  if (root.querySelector("script, link, iframe") || references.some((text) => /(?:https?:)?\/\/[\w-]+\./.test(text))) {
    problems.push("HTMLがスクリプトや外部のURLを参照しています（単体で完結させてください）");
  }

  const allText = compact(root.querySelector("body")?.textContent ?? "");
  for (const mark of definition.marks) {
    if (!allText.includes(compact(mark))) problems.push(`見分ける条件「${mark}」がHTMLの本文にありません`);
  }

  const cells = root.querySelectorAll("[data-field-id]");
  const cellIds = cells.map((cell) => cell.getAttribute("data-field-id")!);
  const definedIds = definition.fields.map((field) => field.id);
  for (const id of duplicates(cellIds)) problems.push(`HTMLに項目ID「${id}」が2つ以上あります`);
  for (const id of duplicates(definedIds)) problems.push(`項目定義に項目ID「${id}」が2つ以上あります`);
  for (const id of new Set(cellIds)) {
    if (!definedIds.includes(id)) problems.push(`HTMLの項目ID「${id}」が項目定義にありません`);
  }

  for (const field of definition.fields) {
    const cell = cells[cellIds.indexOf(field.id)];
    if (!cell) {
      problems.push(`項目定義の「${field.id}」がHTMLにありません`);
      continue;
    }
    const label = cell.getAttribute("aria-label");
    if (label !== field.label) {
      problems.push(`「${field.id}」の表示名がHTML（${label}）と項目定義（${field.label}）で違います`);
    }
    if (field.type === "number" && field.unit && !textOf(cell).includes(compact(field.unit))) {
      problems.push(`「${field.id}」の単位「${field.unit}」がHTMLの記入欄にありません`);
    }
    if (field.type === "choice") {
      // 選択肢は記入欄の中か、離れた場所の一覧（data-options-for で項目IDを示す）にある
      const list = root.querySelector(`[data-options-for="${field.id}"]`) ?? cell;
      const inHtml = list
        .querySelectorAll("[data-option-id]")
        .map((option) => `${option.getAttribute("data-option-id")}=${withoutPunctuation(textOf(option))}`);
      const inDefinition = field.options.map(
        (option) => `${option.id}=${withoutPunctuation(compact(`${option.code ?? ""}${option.label}`))}`,
      );
      if (inHtml.join() !== inDefinition.join()) {
        problems.push(`「${field.id}」の選択肢がHTML（${inHtml}）と項目定義（${inDefinition}）で違います`);
      }
      const codes = field.options.flatMap((option) => (option.code ? [normalizeCode(option.code)] : []));
      if (codes.length > 0 && new Set(codes).size !== field.options.length) {
        problems.push(`「${field.id}」の選択肢の記号が、重複しているか一部にしか付いていません`);
      }
    }
  }
  for (const list of root.querySelectorAll("[data-options-for]")) {
    const id = list.getAttribute("data-options-for")!;
    if (!definition.fields.some((field) => field.id === id && field.type === "choice")) {
      problems.push(`HTMLの選択肢の一覧「${id}」に対応する選択式の項目が、項目定義にありません`);
    }
  }
  return problems;
}

export function assertTemplateConsistent(template: FormTemplate): void {
  const problems = findTemplateProblems(template);
  if (problems.length > 0) {
    throw new ReadError(
      "TEMPLATE_INVALID",
      "帳票のHTMLと項目定義が食い違っているため、読み取りを中止しました。",
      problems.join("\n"),
    );
  }
}

/** 「a.」「(a)」「a）」など、記号の書き方の違いは食い違いとみなさない */
function withoutPunctuation(text: string): string {
  return text.replace(/[\p{P}\p{S}]/gu, "");
}

function duplicates(values: string[]): Set<string> {
  return new Set(values.filter((value, index) => values.indexOf(value) !== index));
}
