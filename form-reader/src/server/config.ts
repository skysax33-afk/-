// 環境変数から読み取り方法を決める。値はサーバーの中だけで使い、画面には渡さない。
import { ReadError } from "../reader/errors";
import { createAnthropicModel } from "../reader/models/anthropic";
import { createMockModel } from "../reader/models/mock";
import type { FormReadingModel } from "../reader/models/model";
import type { ReaderInfo } from "../reader/types";
import { loadMockResponse } from "./form-store";

type Env = Record<string, string | undefined>;

/** 画面に出してよい設定の要約。problem があれば読み取りはできない。 */
export interface ReaderStatus extends ReaderInfo {
  problem: string | null;
}

export function describeReader(env: Env = process.env): ReaderStatus {
  const templateHtml = env.READER_TEMPLATE_HTML !== "off";
  const mode = env.READER_MODE || "mock";
  if (mode === "mock") return { mode, modelId: null, templateHtml, problem: null };
  if (mode !== "anthropic") {
    return { mode: "mock", modelId: null, templateHtml, problem: "READER_MODE には mock か anthropic を設定してください。" };
  }
  const missing = ["ANTHROPIC_API_KEY", "READER_MODEL_ID"].filter((name) => !env[name]);
  return {
    mode,
    modelId: env.READER_MODEL_ID || null,
    templateHtml,
    problem: missing.length > 0 ? `実モデルの設定が足りません: ${missing.join("、")}（サーバーの .env.local に設定してください）。` : null,
  };
}

export async function createModel(
  form: { formId: string; version: string },
  env: Env = process.env,
): Promise<FormReadingModel> {
  const status = describeReader(env);
  if (status.problem) throw new ReadError("CONFIG_INVALID", status.problem);
  if (status.mode === "mock") return createMockModel(await loadMockResponse(form.formId, form.version));
  return createAnthropicModel({
    apiKey: env.ANTHROPIC_API_KEY!,
    modelId: env.READER_MODEL_ID!,
    baseURL: env.ANTHROPIC_BASE_URL || undefined,
  });
}
