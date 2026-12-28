import { ReadError, type ReadErrorCode } from "@/reader/errors";
import { MAX_PHOTO_BYTES, PHOTO_TOO_LARGE_MESSAGE } from "@/reader/photo-format";
import { readForm } from "@/reader/read-form";
import { createModel, describeReader } from "@/server/config";
import { loadFormTemplate } from "@/server/form-store";

/** 失敗したときに画面へ返す内容 */
export interface ReadFailure {
  error: { code: ReadErrorCode; message: string; detail?: string };
}

const STATUS: Record<ReadErrorCode, number> = {
  PHOTO_MISSING: 400,
  PHOTO_TOO_LARGE: 413,
  PHOTO_UNSUPPORTED: 415,
  PHOTO_UNREADABLE: 422,
  REQUEST_INVALID: 400,
  TEMPLATE_NOT_FOUND: 404,
  TEMPLATE_INVALID: 500,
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

/** multipart/form-data: photo（JPEG/PNG）, formId, version → ReadResult または ReadFailure */
export async function POST(request: Request): Promise<Response> {
  try {
    const { photo, formId, version } = await parseRequest(request);
    const template = await loadFormTemplate(formId, version);
    const model = await createModel(template.definition);
    const result = await readForm({
      photo,
      template,
      model,
      includeTemplateHtml: describeReader().templateHtml,
      signal: request.signal,
    });
    return Response.json(result, { headers: HEADERS });
  } catch (error) {
    return failureResponse(error);
  }
}

async function parseRequest(request: Request) {
  // 本文をメモリに読み込む前に断る（photo 以外の項目と区切りの分として少し余裕を持たせる）
  if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES + 64 * 1024) {
    throw new ReadError("PHOTO_TOO_LARGE", PHOTO_TOO_LARGE_MESSAGE);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ReadError("REQUEST_INVALID", "送信内容を読み取れませんでした。もう一度送信してください。");
  }
  const photo = form.get("photo");
  const formId = form.get("formId");
  const version = form.get("version");
  if (!(photo instanceof File)) throw new ReadError("PHOTO_MISSING", "写真が送信されていません。");
  if (typeof formId !== "string" || typeof version !== "string") {
    throw new ReadError("REQUEST_INVALID", "帳票IDと版が送信されていません。");
  }
  return { photo: new Uint8Array(await photo.arrayBuffer()), formId, version };
}

function failureResponse(error: unknown): Response {
  const known = error instanceof ReadError;
  const code = known ? error.code : "INTERNAL";
  // エラー文には送信内容が含まれうるので、種類と発生箇所だけを残す
  const frames = !known && error instanceof Error ? `\n${error.name}\n${error.stack?.split("\n    at ").slice(1).join("\n")}` : "";
  if (code !== "CANCELLED") console.error(`[read] ${code}${frames}`);
  const failure: ReadFailure = {
    error: known
      ? { code, message: error.message, detail: error.detail }
      : { code, message: "サーバーで予期しないエラーが起きました。もう一度読み取ってください。" },
  };
  return Response.json(failure, { status: STATUS[code], headers: HEADERS });
}
