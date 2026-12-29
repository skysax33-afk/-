// 接続先によらず共通の、AIの失敗の伝え方。
import { ReadError } from "../errors";

export const cancelled = () => new ReadError("CANCELLED", "読み取りを中止しました。");

export const timedOut = () =>
  new ReadError("AI_UNAVAILABLE", "AIの応答が時間内に返りませんでした。少し待ってから、もう一度読み取ってください。");

export const refused = () =>
  new ReadError("AI_REFUSED", "AIがこの写真の読み取りを断りました。写真を撮り直すか、手で記録してください。");

export const incomplete = (detail: string) =>
  new ReadError(
    "AI_RESPONSE_INVALID",
    "AIの返却が途中で終わったため、読み取り結果として使えませんでした。もう一度読み取ってください。",
    detail,
  );

/** AIの接続先が返したHTTPステータスに応じたエラー。authMessage は、認証を拒否されたときの直し方 */
export function fromStatus(status: number | undefined, authMessage: string, detail: string): ReadError {
  if (status === 401 || status === 403) return new ReadError("CONFIG_INVALID", authMessage, detail);
  if (status === 404) {
    return new ReadError("CONFIG_INVALID", "設定されたモデルが見つかりません。サーバーの READER_MODEL_ID を確認してください。", detail);
  }
  if (status === 429 || status === 529) {
    return new ReadError("AI_BUSY", "AIが混み合っているか、利用上限に達しています。少し待ってから、もう一度読み取ってください。", detail);
  }
  if (status !== undefined && status >= 500) {
    return new ReadError("AI_UNAVAILABLE", "AIの接続先で障害が起きています。少し待ってから、もう一度読み取ってください。", detail);
  }
  return new ReadError("AI_REJECTED", "AIの接続先がリクエストを受け付けませんでした。モデルIDやアカウントの設定を確認してください。", detail);
}
