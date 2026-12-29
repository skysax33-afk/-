import { ReadError } from "@/reader/errors";
import { identifyForm, type IdentifyResult, matchForms } from "@/reader/identify";
import { createAiModel, describeReader } from "@/server/config";
import { listForms } from "@/server/form-store";
import { assertAccountOwner, getPhoto, parseForm, respond } from "@/server/http";

/** multipart/form-data: photo（JPEG/PNG） → IdentifyResult または Failure */
export function POST(request: Request): Promise<Response> {
  return respond("identify", async (): Promise<IdentifyResult> => {
    const reader = describeReader();
    assertAccountOwner(request, reader.mode);
    const photo = await getPhoto(await parseForm(request));
    const forms = (await listForms()).forms.map((form) => form.definition);
    if (forms.length === 0) throw new ReadError("TEMPLATE_NOT_FOUND", "帳票がまだ登録されていません。先に帳票を登録してください。");
    if (reader.mode === "mock" && !reader.problem) {
      // モックは写真を見ないので見分けられない。登録が1つだけならそれを使い、2つ以上なら人が選ぶ
      const [{ formId, version }] = forms;
      return { ...matchForms(forms, () => false), match: forms.length === 1 ? { formId, version } : null, usage: null };
    }
    return identifyForm({ photo, forms, model: createAiModel(), signal: request.signal });
  });
}
