import { ReadError } from "@/reader/errors";
import { loadFormTemplate } from "@/server/form-store";

/** 印刷用の未記入の帳票。読み取りでAIに渡すHTMLと同じソースをそのまま返す。 */
export async function GET(_request: Request, context: RouteContext<"/forms/[formId]/[version]">) {
  const { formId, version } = await context.params;
  try {
    const { html } = await loadFormTemplate(formId, version);
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    if (error instanceof ReadError) return new Response(error.message, { status: 404 });
    throw error;
  }
}
