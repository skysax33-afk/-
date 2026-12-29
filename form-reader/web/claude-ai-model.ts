// ページを開いている人の Claude に読み取らせる。使用量もその人のアカウントの分になる。
import { ReadError } from "../src/reader/errors";
import { cancelled, incomplete, refused } from "../src/reader/models/failure";
import type { FormReadingModel } from "../src/reader/models/model";
import type { ModelInput } from "../src/reader/prompt";
import { capability, errorCode } from "./claude";
import { cutIntoStrips, toBlob } from "./image";

export const NOT_AVAILABLE = "この画面ではAIを使えません。claude.ai にログインして、このページを開き直してください。";

export function createClaudeAiModel(): FormReadingModel {
  return {
    mode: "claude-ai",
    modelId: null, // どのモデルが答えたかは、ページには知らされない
    async read(input, { signal }) {
      const sample = await capability("sample");
      const limits = await sample?.limits().catch(() => null);
      if (!sample || !limits?.images) throw new ReadError("CONFIG_INVALID", NOT_AVAILABLE);
      const { prompt, images } = await toPrompt(input, limits.images.maxCount);
      try {
        // 手書きの読み取りは間違いが困るので、一番正確なモデルに頼む。写真と読み取り値を残さないように、返事の保存（cache）は切る
        const answer = await sample.json(prompt, { images, signal, modelTier: "complex", cache: false });
        return { text: JSON.stringify(answer), usage: null };
      } catch (error) {
        throw toReadError(error);
      }
    },
  };
}

/** 画像は文章と別に渡すことになるので、番号を付けて文章から指せるようにする */
async function toPrompt(input: ModelInput, maxImages: number): Promise<{ prompt: string; images: Blob[] }> {
  const photos = input.parts.flatMap((part) => (part.type === "image" ? [toBlob(part.photo)] : []));
  // 画像は1枚ずつ約120万画素に縮められる。細かい記入が読めるように、対象の写真を切り分けたものも渡す
  const strips = await cutIntoStrips(photos[0], maxImages - photos.length);
  let number = 0;
  const body = input.parts.map((part) => (part.type === "text" ? part.text : `［画像${++number}］`));
  const [first, last] = [photos.length + 1, photos.length + strips.length];
  const stripNote = `［画像${first}］〜［画像${last}］は、［画像1］を上から順に${strips.length}つに切り分けて拡大したものです。隣どうしは少し重なっているので、同じ記入が2枚に写っていることがあります。位置は［画像1］で、細かい文字は切り分けた画像で確かめてください。`;
  return {
    prompt: [input.system, "添付の画像は、添付した順に［画像1］［画像2］…と呼びます。", ...body, ...(strips.length > 0 ? [stripNote] : [])].join("\n\n"),
    images: [...photos, ...strips],
  };
}

function toReadError(error: unknown): ReadError {
  const code = errorCode(error);
  const { message, reason } = error as { message?: string; reason?: string };
  const detail = `${code}: ${message ?? ""}`;
  switch (code) {
    case "cancelled":
      return cancelled();
    case "refused":
      return refused();
    case "invalid_json":
    case "empty_completion":
      return incomplete(code); // message には読み取った文字が入りうる
    case "not_granted":
      return new ReadError("CONFIG_INVALID", "Claude の使用が許可されていないため、読み取れません。ページを読み込み直し、確認が出たら許可してください。");
    case "session_expired":
      return new ReadError("CONFIG_INVALID", "claude.ai のログインが切れています。ログインし直してから、もう一度読み取ってください。");
    case "rate_limited":
      return new ReadError(
        "AI_BUSY",
        reason === "usage_limit"
          ? "アカウントの使用量が上限に達しています。claude.ai の「設定」の「使用量」で回復する時刻を確かめ、そのあとで読み取ってください。"
          : "短い間に読み取りが続いたため、受け付けられませんでした。少し待ってから、もう一度読み取ってください。",
        detail,
      );
    case "sampling_disabled":
    case "images_unavailable":
    case "not_declared":
    case "capability_disabled":
    case "capability_removed":
      return new ReadError("CONFIG_INVALID", "このアカウントでは、ページから Claude に写真を渡せません。", detail);
    default:
      return new ReadError("AI_UNAVAILABLE", "Claude から返事を受け取れませんでした。少し待ってから、もう一度読み取ってください。", detail);
  }
}
