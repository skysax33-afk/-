"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { RegisteredForm } from "@/server/form-store";
import type { Failure } from "@/server/http";
import { askConfirm, BlankFormLink, request } from "./platform";

/** 登録済みの帳票の一覧。見分ける条件を確かめ、登録・修正・削除へ進む。 */
export function FormList(props: {
  forms: RegisteredForm[];
  brokenForms: string[];
  /** 新しい帳票を保存できないときの理由。省略すれば登録できる */
  registrationProblem?: string | null;
}) {
  const { forms, brokenForms } = props;
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);

  const remove = async (form: RegisteredForm) => {
    const { formId, title } = form.definition;
    if (!(await askConfirm(`「${title}」の登録を削除しますか。以前の版も含めて消え、元に戻せません。`))) return;
    try {
      const response = await request(`/api/forms/${formId}`, { method: "DELETE" });
      const data = (await response.json()) as Partial<Failure>;
      setProblem(data.error?.message ?? null);
      router.refresh();
    } catch {
      setProblem("サーバーと通信できませんでした。もう一度削除してください。");
    }
  };

  return (
    <section className="form-list">
      <h2>読み取れる帳票</h2>
      {problem && <p className="notice error" role="alert">{problem}</p>}
      {brokenForms.length > 0 && <p className="notice warn">登録内容を読み込めない帳票があります: {brokenForms.join("、")}</p>}
      {forms.length > 0 && (
        <ul>
          {forms.map((form) => {
            const { formId, version, title, marks, fields } = form.definition;
            return (
              <li key={formId} data-form-id={formId}>
                <h3>{title}</h3>
                <p className="muted">
                  {marks.length > 0 ? `見分ける条件: ${marks.map((mark) => `「${mark}」`).join("")}` : "見分ける条件がないため、読み取るときに選びます"}
                </p>
                <p className="muted">記入欄 {fields.length}件　版 {version}</p>
                <div className="button-row">
                  <BlankFormLink form={form} />
                  {form.editable && <Link href={`/register?form=${formId}`}>直す</Link>}
                  {form.editable && <button type="button" className="link" onClick={() => remove(form)}>削除</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {props.registrationProblem ? (
        <p className="muted" role="status">{props.registrationProblem}</p>
      ) : (
        <Link href="/register" className="button large">PDF・写真から帳票を登録する</Link>
      )}
    </section>
  );
}
