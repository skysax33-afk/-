import { deleteForm } from "@/server/form-store";
import { respond } from "@/server/http";

/** 登録画面で作った帳票を、すべての版ごと削除する */
export function DELETE(_request: Request, context: RouteContext<"/api/forms/[formId]">): Promise<Response> {
  return respond("forms", async () => {
    await deleteForm((await context.params).formId);
    return {};
  });
}
