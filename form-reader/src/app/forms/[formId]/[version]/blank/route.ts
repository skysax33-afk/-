import { loadBlankImage } from "@/server/form-store";
import { fileResponse } from "@/server/http";

/** 登録に使った未記入の見本 */
export async function GET(_request: Request, context: RouteContext<"/forms/[formId]/[version]/blank">) {
  const { formId, version } = await context.params;
  return fileResponse(() => loadBlankImage(formId, version), { "content-type": "image/jpeg", "cache-control": "no-cache" });
}
