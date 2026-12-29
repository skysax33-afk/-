import { loadFormTemplate } from "@/server/form-store";
import { fileResponse } from "@/server/http";

/** 未記入の帳票。読み取りでAIに渡すHTMLと同じソースをそのまま返す。 */
export async function GET(_request: Request, context: RouteContext<"/forms/[formId]/[version]">) {
  const { formId, version } = await context.params;
  return fileResponse(async () => (await loadFormTemplate(formId, version)).html, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
  });
}
