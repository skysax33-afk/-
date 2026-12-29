// src/server/config.ts の代わり。このページの読み取り方法は1つだけ。
import type { ReaderStatus } from "../src/server/config";
import { capability } from "./claude";
import { createClaudeAiModel, NOT_AVAILABLE } from "./claude-ai-model";

export function describeReader(): ReaderStatus {
  return { mode: "claude-ai", modelId: null, templateHtml: true, problem: null };
}

/** 使えるかどうかは少し待たないと分からないので、画面を出したあとで確かめる */
export async function checkReader(): Promise<ReaderStatus> {
  return { ...describeReader(), problem: (await capability("sample")) ? null : NOT_AVAILABLE };
}

export const createAiModel = () => createClaudeAiModel();
export const createModel = async () => createClaudeAiModel();
