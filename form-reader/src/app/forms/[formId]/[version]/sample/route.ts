import { loadSamplePhoto } from "@/server/form-store";
import { fileResponse } from "@/server/http";

/** 動作確認用の記入済みサンプル写真 */
export async function GET(_request: Request, context: RouteContext<"/forms/[formId]/[version]/sample">) {
  const { formId, version } = await context.params;
  return fileResponse(() => loadSamplePhoto(formId, version), { "content-type": "image/jpeg" });
}
