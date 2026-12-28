// 登録済みの帳票を forms/<帳票ID>/<版>/ から読み込む。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { formDefinitionSchema, type FormTemplate } from "../reader/definition";
import { ReadError } from "../reader/errors";

export const DEFAULT_FORM = { formId: "day-service-record", version: "1.0" };

async function readFormFile(formId: string, version: string, ...file: string[]): Promise<Buffer> {
  // 画面から届くIDと版をパスに使うため、フォルダー名に使える文字だけを通す
  if (/^[a-z0-9-]+$/.test(formId) && /^\d+(\.\d+)*$/.test(version)) {
    try {
      return await readFile(path.join(process.cwd(), "forms", formId, version, ...file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw new ReadError("TEMPLATE_NOT_FOUND", "指定された帳票ID・版は登録されていません。");
}

export async function loadFormTemplate(formId: string, version: string): Promise<FormTemplate> {
  const [html, json] = await Promise.all([
    readFormFile(formId, version, "form.html"),
    readFormFile(formId, version, "definition.json"),
  ]);
  const definition = formDefinitionSchema.safeParse(JSON.parse(json.toString("utf8")));
  if (!definition.success) {
    throw new ReadError("TEMPLATE_INVALID", "帳票の項目定義に誤りがあります。", definition.error.message);
  }
  return { html: html.toString("utf8"), definition: definition.data };
}

export async function loadMockResponse(formId: string, version: string): Promise<string> {
  return (await readFormFile(formId, version, "mock-response.json")).toString("utf8");
}

export function loadSamplePhoto(formId: string, version: string): Promise<Buffer> {
  return readFormFile(formId, version, "samples", "sample-01.jpg");
}
