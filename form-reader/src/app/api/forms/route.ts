import { ReadError } from "@/reader/errors";
import { formLayoutSchema } from "@/registration/layout";
import { saveForm } from "@/server/form-store";
import { getPhoto, getText, parseForm, respond } from "@/server/http";

/**
 * 見本を囲った内容を、帳票として登録する（直したときは新しい版になる）。
 * multipart/form-data: formId, layout（FormLayout のJSON）, baseVersion（直す元の版。新規なら空）, photo（未記入の見本。元の版のままなら省略） → FormRef または Failure
 *
 * PUT と DELETE は、ほかのサイトのページから送ろうとしてもブラウザが止める（POST の multipart は止まらない）。
 */
export function PUT(request: Request): Promise<Response> {
  return respond("forms", async () => {
    const form = await parseForm(request);
    const layout = formLayoutSchema.safeParse(parseJson(getText(form, "layout")));
    if (!layout.success) throw new ReadError("FORM_INVALID", "登録の内容に誤りがあります。", layout.error.message);
    return saveForm({
      formId: getText(form, "formId"),
      baseVersion: getText(form, "baseVersion") || null,
      layout: layout.data,
      image: form.has("photo") ? await getPhoto(form) : null,
    });
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ReadError("REQUEST_INVALID", "送信内容を読み取れませんでした。もう一度送信してください。");
  }
}
