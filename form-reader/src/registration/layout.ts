// 見本を囲って登録した内容（layout.json）。項目定義とHTMLはここから作るので、直すときの元データになる。
import { z } from "zod";
import { fieldSchema } from "../reader/definition";

const ratio = z.number().min(0).max(1);
const rectSchema = z
  .strictObject({ x: ratio, y: ratio, width: ratio.positive(), height: ratio.positive() })
  .refine((rect) => rect.x + rect.width <= 1.0001 && rect.y + rect.height <= 1.0001, "範囲が用紙からはみ出しています");

export const formLayoutSchema = z.strictObject({
  title: z.string().trim().min(1).max(100),
  /** 見分ける条件と、それが印刷されている場所 */
  marks: z.array(z.strictObject({ text: z.string().trim().min(1).max(200), rect: rectSchema })).min(1).max(20),
  fields: z
    .array(
      z.strictObject({
        field: fieldSchema,
        /** 記入欄 */
        rect: rectSchema,
        /** 記入欄と離れた場所にある、選択肢の一覧 */
        optionsRect: rectSchema.optional(),
      }),
    )
    .min(1)
    .max(200),
});

export type FormLayout = z.infer<typeof formLayoutSchema>;
