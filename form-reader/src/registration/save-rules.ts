// 帳票を保存するときの決まり。保存先（サーバーのフォルダー、claude.ai のページ）によらず共通。
import { type FormDefinition, formIdSchema, type FormRef } from "../reader/definition";
import { ReadError } from "../reader/errors";
import { areIndistinguishable } from "../reader/identify";
import { findTemplateProblems } from "../reader/template";
import { buildDefinition, buildHtml } from "./generate";
import type { FormLayout } from "./layout";

export function assertFormId(formId: string): void {
  if (!formIdSchema.safeParse(formId).success) throw new ReadError("FORM_INVALID", "帳票IDは、英小文字・数字・- で書いてください。");
}

/** 保存する版を決める。直す元の版（新しい帳票なら null）が最新でなければ、ほかの人の変更を消さないように断る */
export function decideVersion(formId: string, latest: string | null, baseVersion: string | null): string {
  if (latest !== baseVersion) {
    throw new ReadError(
      "FORM_CONFLICT",
      baseVersion === null
        ? `帳票ID「${formId}」はすでに使われています。別の帳票IDにしてください。`
        : "この帳票は、ほかの画面で更新または削除されました。最初の画面から開き直してください。",
    );
  }
  // 1.0 → 1.1 → 1.2
  return baseVersion === null ? "1.0" : baseVersion.replace(/\d+$/, (last) => String(Number(last) + 1));
}

/** 登録済みの帳票と条件が同じなら、見分けられないので断る */
export function assertDistinguishable(definition: FormDefinition, registered: FormDefinition[]): void {
  const twin = registered.find((other) => other.formId !== definition.formId && areIndistinguishable(other, definition));
  if (!twin) return;
  throw new ReadError(
    "FORM_CONFLICT",
    `見分ける条件が、登録済みの「${twin.title}」と同じため区別できません。様式番号や事業所名など、違いが分かる文字も囲んでください。`,
  );
}

/** 囲った内容から項目定義とHTMLを作る。page は見本画像の大きさ */
export function buildForm(ref: FormRef, layout: FormLayout, page: { width: number; height: number }): { definition: FormDefinition; html: string } {
  const definition = buildDefinition(ref, layout);
  const html = buildHtml(ref, layout, page);
  const problems = findTemplateProblems({ definition, html });
  if (problems.length > 0) throw new ReadError("FORM_INVALID", "登録の内容に誤りがあります。", problems.join("\n"));
  return { definition, html };
}
