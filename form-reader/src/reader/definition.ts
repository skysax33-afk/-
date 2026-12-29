// 帳票の項目定義。画面・プロンプト・検証はすべてこの定義（definition.json）を参照する。
import { z } from "zod";

const base = {
  id: z.string().regex(/^[a-z][a-z0-9_]*$/, "項目IDは英小文字・数字・_ で書いてください"),
  label: z.string().min(1),
};

const choiceOptionSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  /** 「a」「ア」「1」などの記号。選択肢の一覧とは別の記入欄に、記号を書く項目で使う */
  code: z.string().min(1).optional(),
});

export const fieldSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("date") }),
  z.strictObject({ ...base, type: z.literal("text"), multiline: z.boolean().optional() }),
  z.strictObject({
    ...base,
    type: z.literal("number"),
    unit: z.string().min(1).optional(),
    /** 小数点以下の桁数。0 なら整数 */
    decimals: z.int().min(0),
    /** あり得る値の範囲。外れた値は要確認になる */
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("choice"),
    options: z.array(choiceOptionSchema).min(2),
  }),
]);

export const formIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "帳票IDは英小文字・数字・- で書いてください");
export const versionSchema = z.string().regex(/^\d+(\.\d+)*$/);

export const formDefinitionSchema = z.strictObject({
  formId: formIdSchema,
  version: versionSchema,
  title: z.string().min(1),
  /** 見分ける条件。この帳票に必ず印刷されている文字（題名・様式番号など）。すべて見つかった写真をこの帳票とみなす */
  marks: z.array(z.string().min(1)).default([]),
  fields: z.array(fieldSchema).min(1),
});

export type ChoiceOption = z.infer<typeof choiceOptionSchema>;
export type FieldDefinition = z.infer<typeof fieldSchema>;
export type FormDefinition = z.infer<typeof formDefinitionSchema>;

export interface FormRef {
  formId: string;
  version: string;
}

/** 帳票テンプレート一式。呼び出し元（この試作ではサーバー、将来は PAiBO）が用意して渡す。 */
export interface FormTemplate {
  definition: FormDefinition;
  /** 未記入の帳票HTMLのソース。見本を囲って登録した帳票では、囲った範囲から自動で作ったもの */
  html: string;
  /** 見本を囲って登録した帳票だけが持つ、記入欄を番号付きの枠で示した未記入の見本（JPEG/PNG）。番号は fields の順 */
  guideImage?: Uint8Array;
}
