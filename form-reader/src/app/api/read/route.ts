import type { FormDefinition } from "@/reader/definition";
import { readForm } from "@/reader/read-form";
import type { ReadResult } from "@/reader/types";
import { createModel, describeReader } from "@/server/config";
import { loadFormTemplate } from "@/server/form-store";
import { assertAccountOwner, getPhoto, getText, parseForm, respond } from "@/server/http";

export interface ReadResponse {
  result: ReadResult;
  /** 読み取りに使った項目定義。画面を開いたあとに帳票が直されていても、結果と食い違わないように一緒に返す */
  definition: FormDefinition;
}

/** multipart/form-data: photo（JPEG/PNG）, formId, version → ReadResponse または Failure */
export function POST(request: Request): Promise<Response> {
  return respond("read", async (): Promise<ReadResponse> => {
    const reader = describeReader();
    assertAccountOwner(request, reader.mode);
    const form = await parseForm(request);
    const photo = await getPhoto(form);
    const template = await loadFormTemplate(getText(form, "formId"), getText(form, "version"));
    const result = await readForm({
      photo,
      template,
      model: await createModel(template.definition),
      includeTemplateHtml: reader.templateHtml,
      signal: request.signal,
    });
    return { result, definition: template.definition };
  });
}
