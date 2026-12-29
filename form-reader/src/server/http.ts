// APIの受付と応答の共通処理。
import { ReadError, type ReadErrorCode } from "../reader/errors";
import { MAX_PHOTO_BYTES, PHOTO_TOO_LARGE_MESSAGE } from "../reader/photo-format";
import type { ReaderInfo } from "../reader/types";

/** 失敗したときに画面へ返す内容 */
export interface Failure {
  error: { code: ReadErrorCode; message: string; detail?: string };
}

const STATUS: Record<ReadErrorCode, number> = {
  PHOTO_MISSING: 400,
  PHOTO_TOO_LARGE: 413,
  PHOTO_UNSUPPORTED: 415,
  PHOTO_UNREADABLE: 422,
  REQUEST_INVALID: 400,
  THIS_COMPUTER_ONLY: 403,
  TEMPLATE_NOT_FOUND: 404,
  TEMPLATE_INVALID: 500,
  FORM_INVALID: 422,
  FORM_CONFLICT: 409,
  CONFIG_INVALID: 500,
  AI_REJECTED: 502,
  AI_BUSY: 503,
  AI_UNAVAILABLE: 503,
  AI_REFUSED: 502,
  AI_RESPONSE_INVALID: 502,
  CANCELLED: 499,
  INTERNAL: 500,
};

// 写真と読み取り値は、このリクエストの間だけメモリに置く。保存もログ出力もしない。
const HEADERS = { "cache-control": "no-store" };

/** 処理を実行し、結果をJSONで返す。失敗は Failure にする */
export async function respond(name: string, handle: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await handle(), { headers: HEADERS });
  } catch (error) {
    return failureResponse(name, error);
  }
}

/**
 * Claude Code での読み取りは、アプリを起動した人のアカウントの使用量を使う。
 * 同じネットワークのほかの端末から使われないように、アプリを起動したPCのブラウザからだけ受け付ける。
 */
export function assertAccountOwner(request: Request, mode: ReaderInfo["mode"]) {
  if (mode !== "claude-code") return;
  const { hostname } = new URL(`http://${request.headers.get("host")}`);
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return;
  throw new ReadError(
    "THIS_COMPUTER_ONLY",
    "Claude Code での読み取りは、アプリを起動したPCのブラウザ（http://localhost:3000 など）からだけ使えます。スマホの写真は、PCに移してから「画像を選ぶ」で開いてください。",
  );
}

/** multipart/form-data を受け取る。上限を超える写真は、本文をメモリに読み込む前に断る */
export async function parseForm(request: Request): Promise<FormData> {
  // 写真以外の項目と区切りの分として少し余裕を持たせる
  if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES + 512 * 1024) {
    throw new ReadError("PHOTO_TOO_LARGE", PHOTO_TOO_LARGE_MESSAGE);
  }
  try {
    return await request.formData();
  } catch {
    throw new ReadError("REQUEST_INVALID", "送信内容を読み取れませんでした。もう一度送信してください。");
  }
}

export async function getPhoto(form: FormData): Promise<Uint8Array> {
  const photo = form.get("photo");
  if (!(photo instanceof File)) throw new ReadError("PHOTO_MISSING", "写真が送信されていません。");
  return new Uint8Array(await photo.arrayBuffer());
}

export function getText(form: FormData, name: string): string {
  const value = form.get(name);
  if (typeof value !== "string") throw new ReadError("REQUEST_INVALID", `送信内容に ${name} がありません。`);
  return value;
}

/** 登録済みの帳票のファイルを返す。登録がなければ 404 */
export async function fileResponse(load: () => Promise<Buffer | string>, headers: Record<string, string>): Promise<Response> {
  try {
    const content = await load();
    return new Response(typeof content === "string" ? content : new Uint8Array(content), { headers });
  } catch (error) {
    if (error instanceof ReadError) return new Response(error.message, { status: STATUS[error.code] });
    throw error;
  }
}

function failureResponse(name: string, error: unknown): Response {
  const known = error instanceof ReadError;
  const code = known ? error.code : "INTERNAL";
  // エラー文には送信内容が含まれうるので、種類と発生箇所だけを残す
  const frames = !known && error instanceof Error ? `\n${error.name}\n${error.stack?.split("\n    at ").slice(1).join("\n")}` : "";
  if (code !== "CANCELLED") console.error(`[${name}] ${code}${frames}`);
  const failure: Failure = {
    error: known
      ? { code, message: error.message, detail: error.detail }
      : { code, message: "サーバーで予期しないエラーが起きました。もう一度やり直してください。" },
  };
  return Response.json(failure, { status: STATUS[code], headers: HEADERS });
}
