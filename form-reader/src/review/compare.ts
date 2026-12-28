// 読み取り結果を正解データと比べて分類する（HTMLあり・なしや、撮影方法の違いを比べるため）。
import type { FieldValue } from "../reader/field-value";
import type { FieldReading } from "../reader/types";

export type Outcome = "正解" | "不一致" | "空欄の誤認" | "要確認";
export const OUTCOMES: Outcome[] = ["正解", "不一致", "空欄の誤認", "要確認"];

/** expected は紙に実際に書いた値。null は空欄 */
export function classify(reading: FieldReading, expected: FieldValue | null): Outcome {
  if (reading.status === "needs_review") return "要確認";
  if (reading.value === expected) return "正解";
  // 空欄に値を入れた場合と、記入を空欄とした場合の両方
  return reading.value === null || expected === null ? "空欄の誤認" : "不一致";
}
