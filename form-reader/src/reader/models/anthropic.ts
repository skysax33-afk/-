import Anthropic from "@anthropic-ai/sdk";
import { ReadError } from "../errors";
import type { ModelInput } from "../prompt";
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
      return extractJsonText(message);
    },
  };
}

function toContentBlock(part: ModelInput["parts"][number]): Anthropic.ContentBlockParam {
  if (part.type === "text") return { type: "text", text: part.text };
  return { type: "image", source: { type: "base64", media_type: part.photo.mediaType, data: part.photo.base64 } };
}

function extractJsonText(message: Anthropic.Message): string {
  if (message.stop_reason === "refusal") {
    throw new ReadError("AI_REFUSED", "AIがこの写真の読み取りを断りました。写真を撮り直すか、手で記録してください。");
  }
  const text = message.content.findLast((block) => block.type === "text")?.text;
  if (message.stop_reason !== "end_turn" || !text) {
    throw new ReadError(
      "AI_RESPONSE_INVALID",
      "AIの返却が途中で終わったため、読み取り結果として使えませんでした。もう一度読み取ってください。",
      `stop_reason: ${message.stop_reason}`,
    );
  }
  return text;
}

function toReadError(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) return new ReadError("CANCELLED", "読み取りを中止しました。");
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ReadError("AI_UNAVAILABLE", "AIの応答が時間内に返りませんでした。少し待ってから、もう一度読み取ってください。");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ReadError("AI_UNAVAILABLE", "AIの接続先につながりませんでした。サーバーのネットワークと接続先の設定を確認してください。");
  }
  if (!(error instanceof Anthropic.APIError)) return error;

  const detail = `HTTP ${error.status}: ${error.message}`;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ReadError("CONFIG_INVALID", "AIの接続先に認証を拒否されました。サーバーの APIキー の設定を確認してください。", detail);
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new ReadError("CONFIG_INVALID", "設定されたモデルが見つかりません。サーバーの READER_MODEL_ID を確認してください。", detail);
  }
  if (error instanceof Anthropic.RateLimitError || error.status === 529) {
    return new ReadError("AI_BUSY", "AIが混み合っているか、利用上限に達しています。少し待ってから、もう一度読み取ってください。", detail);
  }
  if (error.status !== undefined && error.status >= 500) {
    return new ReadError("AI_UNAVAILABLE", "AIの接続先で障害が起きています。少し待ってから、もう一度読み取ってください。", detail);
  }
  return new ReadError("AI_REJECTED", "AIの接続先がリクエストを受け付けませんでした。モデルIDやアカウントの設定を確認してください。", detail);
}
