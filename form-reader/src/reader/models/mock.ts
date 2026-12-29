import type { FormReadingModel } from "./model";

/** 写真を見ずに、用意した固定の返却を返す。検証から先は実モデルと同じ処理を通る。 */
export function createMockModel(fixedResponse: string): FormReadingModel {
  return { mode: "mock", modelId: null, read: async () => ({ text: fixedResponse, usage: null }) };
}
