// 環境変数から読み取り方法を決める。値はサーバーの中だけで使い、画面には渡さない。
import type { FormRef } from "../reader/definition";
import { ReadError } from "../reader/errors";
import { createAnthropicModel } from "../reader/models/anthropic";
import { createClaudeCodeModel } from "../reader/models/claude-code";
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
  if (mode !== "anthropic" && mode !== "claude-code") {
    return { mode: "mock", modelId: null, templateHtml, problem: "READER_MODE には mock・claude-code・anthropic のどれかを設定してください。" };
  }
  const required = mode === "anthropic" ? ["ANTHROPIC_API_KEY", "READER_MODEL_ID"] : ["READER_MODEL_ID"];
  const missing = required.filter((name) => !env[name]);
  return {
    mode,
    modelId: env.READER_MODEL_ID || null,
    templateHtml,
    problem: missing.length > 0 ? `実モデルの設定が足りません: ${missing.join("、")}（サーバーの .env.local に設定してください）。` : null,
  };
}

/** 指定された帳票を読み取るモデル。モックのときは、その帳票の固定結果を返す */
export async function createModel(form: FormRef, env: Env = process.env): Promise<FormReadingModel> {
  if (describeReader(env).mode === "mock" && !describeReader(env).problem) {
    return createMockModel(await loadMockResponse(form.formId, form.version));
  }
  return createAiModel(env);
}

/** 実モデル。設定が足りなければ、足りない設定名を伝える */
export function createAiModel(env: Env = process.env): FormReadingModel {
  const { mode, problem } = describeReader(env);
  if (problem) throw new ReadError("CONFIG_INVALID", problem);
  if (mode === "claude-code") {
    const path = env.READER_CLAUDE_PATH || "claude";
    // npm で入れた Claude Code の本体（cli.js）を指定されたときは、Node.js で動かす
    return createClaudeCodeModel({ command: /\.[cm]?js$/.test(path) ? [process.execPath, path] : [path], modelId: env.READER_MODEL_ID! });
  }
  return createAnthropicModel({
    apiKey: env.ANTHROPIC_API_KEY!,
    modelId: env.READER_MODEL_ID!,
    baseURL: env.ANTHROPIC_BASE_URL || undefined,
  });
}
