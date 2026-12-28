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

const fieldSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("date") }),
  z.strictObject({ ...base, type: z.literal("text"), multiline: z.boolean().optional() }),
  z.strictObject({
    ...base,
    type: z.literal("number"),
    unit: z.string().min(1).optional(),
    /** 小数点以下の桁数。0 なら整数 */
    decimals: z.int().min(0),
    min: z.number(),
    max: z.number(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("choice"),
    options: z.array(choiceOptionSchema).min(2),
  }),
]);

export const formDefinitionSchema = z.strictObject({
  formId: z.string().regex(/^[a-z0-9-]+$/),
  version: z.string().regex(/^\d+(\.\d+)*$/),
  title: z.string().min(1),
  fields: z.array(fieldSchema).min(1),
});

export type ChoiceOption = z.infer<typeof choiceOptionSchema>;
export type FieldDefinition = z.infer<typeof fieldSchema>;
export type FormDefinition = z.infer<typeof formDefinitionSchema>;

/** 帳票テンプレート一式。呼び出し元（この試作ではサーバー、将来は PAiBO）が用意して渡す。 */
export interface FormTemplate {
  definition: FormDefinition;
  /** 未記入の帳票HTMLのソース */
  html: string;
}
