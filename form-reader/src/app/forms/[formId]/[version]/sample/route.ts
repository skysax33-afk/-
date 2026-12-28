import { ReadError } from "@/reader/errors";
import { loadSamplePhoto } from "@/server/form-store";

/** 動作確認用の記入済みサンプル写真 */
export async function GET(_request: Request, context: RouteContext<"/forms/[formId]/[version]/sample">) {
  const { formId, version } = await context.params;
  try {
    return new Response(new Uint8Array(await loadSamplePhoto(formId, version)), {
      headers: { "content-type": "image/jpeg" },
    });
  } catch (error) {
    if (error instanceof ReadError) return new Response(error.message, { status: 404 });
    throw error;
  }
}
