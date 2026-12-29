// 読み取り処理の入口。画面にも Next.js にも依存しないので、PAiBO へはこのフォルダーごと渡せる。
import type { FormTemplate } from "./definition";
import type { FormReadingModel } from "./models/model";
import { preparePhoto } from "./photo";
import { buildModelInput } from "./prompt";
import { assertTemplateConsistent } from "./template";
import type { ReadResult } from "./types";
import { validateModelOutput } from "./validate";

export interface ReadFormOptions {
  /** JPEG または PNG のファイルの中身 */
  photo: Uint8Array;
  /** 帳票ID・版に対応するテンプレート。取得は呼び出し元の役目 */
  template: FormTemplate;
  model: FormReadingModel;
  /** false で見本（未記入HTMLと見本画像）を渡さずに読み取る（見本の効果を比べるとき用）。省略時は true */
  includeTemplateHtml?: boolean;
  signal?: AbortSignal;
}

export async function readForm(options: ReadFormOptions): Promise<ReadResult> {
  const { template, model, includeTemplateHtml = true, signal } = options;
  assertTemplateConsistent(template);
  const photo = await preparePhoto(options.photo);
  const guide = template.guideImage && (await preparePhoto(template.guideImage));
  const input = buildModelInput({ template, photo, guide, includeTemplateHtml });
  const { text, usage } = await model.read(input, { signal });
  const { fields, warnings } = validateModelOutput(template.definition, text);
  return {
    formId: template.definition.formId,
    version: template.definition.version,
    reader: { mode: model.mode, modelId: model.modelId, templateHtml: includeTemplateHtml },
    fields,
    warnings,
    usage,
  };
}
