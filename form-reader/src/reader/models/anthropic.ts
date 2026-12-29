import Anthropic from "@anthropic-ai/sdk";
import { ReadError } from "../errors";
import type { ModelInput } from "../prompt";
import type { AiUsage } from "../types";
import { cancelled, fromStatus, incomplete, refused, timedOut } from "./failure";
import type { FormReadingModel } from "./model";

const TIMEOUT_MS = 180_000;

export function createAnthropicModel(config: {
  apiKey: string;
  modelId: string;
  /** 省略時は Anthropic の標準の接続先 */
  baseURL?: string;
}): FormReadingModel {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    timeout: TIMEOUT_MS,
    maxRetries: 1,
    // SDKのデバッグログにはリクエスト本文（写真・読み取り値）が含まれるため、環境変数に関係なく止める
    logLevel: "off",
  });
  return {
    mode: "anthropic",
    modelId: config.modelId,
    async read(input, { signal }) {
      let message: Anthropic.Message;
      try {
        message = await client.messages.create(
          {
            model: config.modelId,
            max_tokens: 16000,
            system: input.system,
            messages: [{ role: "user", content: input.parts.map(toContentBlock) }],
            output_config: {
              effort: "medium",
              format: { type: "json_schema", schema: input.outputSchema },
            },
          },
          { signal },
        );
      } catch (error) {
        throw toReadError(error);
      }
      return { text: extractJsonText(message), usage: toUsage(message.usage) };
    },
  };
}

function toContentBlock(part: ModelInput["parts"][number]): Anthropic.ContentBlockParam {
  if (part.type === "text") return { type: "text", text: part.text };
  return { type: "image", source: { type: "base64", media_type: part.photo.mediaType, data: part.photo.base64 } };
}

function extractJsonText(message: Anthropic.Message): string {
  if (message.stop_reason === "refusal") throw refused();
  const text = message.content.findLast((block) => block.type === "text")?.text;
  if (message.stop_reason !== "end_turn" || !text) throw incomplete(`stop_reason: ${message.stop_reason}`);
  return text;
}

function toUsage(usage: Anthropic.Usage): AiUsage {
  return {
    inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
  };
}

function toReadError(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) return cancelled();
  if (error instanceof Anthropic.APIConnectionTimeoutError) return timedOut();
  if (error instanceof Anthropic.APIConnectionError) {
    return new ReadError("AI_UNAVAILABLE", "AIの接続先につながりませんでした。サーバーのネットワークと接続先の設定を確認してください。");
  }
  if (!(error instanceof Anthropic.APIError)) return error;
  return fromStatus(
    error.status,
    "AIの接続先に認証を拒否されました。サーバーの APIキー の設定を確認してください。",
    `HTTP ${error.status}: ${error.message}`,
  );
}
