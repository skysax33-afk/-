// 登録済みの帳票を <登録先>/<帳票ID>/<版>/ に読み書きする。登録先は forms/（環境変数 READER_FORMS_DIR で変えられる）。
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {
  type FormDefinition,
  formDefinitionSchema,
  formIdSchema,
  type FormRef,
  type FormTemplate,
  versionSchema,
} from "../reader/definition";
import { ReadError } from "../reader/errors";
import { areIndistinguishable } from "../reader/identify";
import { preparePhoto } from "../reader/photo";
import { findTemplateProblems } from "../reader/template";
import { buildDefinition, buildHtml } from "../registration/generate";
import { type FormLayout, formLayoutSchema } from "../registration/layout";
import { drawGuide } from "./guide-image";

export const DEFAULT_FORM = { formId: "day-service-record", version: "1.0" };

const SAMPLE = ["samples", "sample-01.jpg"];

export interface RegisteredForm {
  definition: FormDefinition;
  /** 登録画面で作った帳票か（画面から直したり削除したりできる） */
  editable: boolean;
  /** 記入済みのサンプル写真があるか */
  hasSample: boolean;
}

const formsDir = () => path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.READER_FORMS_DIR || "forms");

async function readIfExists(...segments: string[]): Promise<Buffer | null> {
  try {
    return await readFile(path.join(/*turbopackIgnore: true*/ formsDir(), ...segments));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** 画面から届くIDと版をパスに使うため、フォルダー名に使える文字だけを通す */
async function findFormFile(formId: string, version: string, ...file: string[]): Promise<Buffer | null> {
  if (!formIdSchema.safeParse(formId).success || !versionSchema.safeParse(version).success) return null;
  return readIfExists(formId, version, ...file);
}

async function readFormFile(formId: string, version: string, ...file: string[]): Promise<Buffer> {
  const content = await findFormFile(formId, version, ...file);
  if (!content) throw new ReadError("TEMPLATE_NOT_FOUND", "指定された帳票ID・版は登録されていません。");
  return content;
}

async function loadDefinition(formId: string, version: string): Promise<FormDefinition> {
  const json = await readFormFile(formId, version, "definition.json");
  const definition = formDefinitionSchema.safeParse(parseJson(json));
  if (!definition.success) {
    throw new ReadError("TEMPLATE_INVALID", "帳票の項目定義に誤りがあります。", definition.error.message);
  }
  return definition.data;
}

function parseJson(content: Buffer): unknown {
  try {
    return JSON.parse(content.toString("utf8"));
  } catch {
    return undefined;
  }
}

export async function loadFormTemplate(formId: string, version: string): Promise<FormTemplate> {
  const [html, definition, guideImage] = await Promise.all([
    readFormFile(formId, version, "form.html"),
    loadDefinition(formId, version),
    findFormFile(formId, version, "guide.jpg"),
  ]);
  return { html: html.toString("utf8"), definition, ...(guideImage && { guideImage }) };
}

/** モックの固定結果。用意していない帳票では、全項目を要確認にして手で入力できるようにする */
export async function loadMockResponse(formId: string, version: string): Promise<string> {
  const fixed = await findFormFile(formId, version, "mock-response.json");
  if (fixed) return fixed.toString("utf8");
  const { fields } = await loadDefinition(formId, version);
  const reason = "モックのため、写真を読み取っていません";
  return JSON.stringify({ fields: fields.map(({ id }) => ({ field_id: id, status: "needs_review", raw_text: "", value: "", reason })) });
}

export function loadSamplePhoto(formId: string, version: string): Promise<Buffer> {
  return readFormFile(formId, version, ...SAMPLE);
}

/** 登録画面で使った未記入の見本 */
export function loadBlankImage(formId: string, version: string): Promise<Buffer> {
  return readFormFile(formId, version, "blank.jpg");
}

export async function loadLayout(formId: string): Promise<{ version: string; layout: FormLayout }> {
  const version = (await latestVersion(formId)) ?? "";
  const layout = formLayoutSchema.safeParse(parseJson(await readFormFile(formId, version, "layout.json")));
  if (!layout.success) throw new ReadError("TEMPLATE_INVALID", "帳票の登録内容に誤りがあります。", layout.error.message);
  return { version, layout: layout.data };
}

/** 帳票ごとに最新の版だけを返す。読み込めない帳票は、ほかの帳票を使えるように分けて返す */
export async function listForms(): Promise<{ forms: RegisteredForm[]; broken: string[] }> {
  const formIds = (await listDir()).filter((name) => formIdSchema.safeParse(name).success);
  const broken: string[] = [];
  const forms = await Promise.all(
    formIds.map(async (formId): Promise<RegisteredForm | null> => {
      const version = await latestVersion(formId);
      if (!version) return null;
      try {
        const [definition, layout, sample] = await Promise.all([
          loadDefinition(formId, version),
          findFormFile(formId, version, "layout.json"),
          findFormFile(formId, version, ...SAMPLE),
        ]);
        return { definition, editable: layout !== null, hasSample: sample !== null };
      } catch (error) {
        if (!(error instanceof ReadError)) throw error;
        broken.push(`${formId} ${version}`);
        return null;
      }
    }),
  );
  return {
    forms: forms.filter((form) => form !== null).sort((a, b) => a.definition.title.localeCompare(b.definition.title, "ja")),
    broken: broken.sort(),
  };
}

/** 新しい版として保存する。前の版は、過去の読み取り結果の項目を確かめられるように残す */
export async function saveForm(request: {
  formId: string;
  /** 直す元の版。新しい帳票なら null */
  baseVersion: string | null;
  layout: FormLayout;
  /** 未記入の見本（JPEG/PNG）。null なら元の版の見本を使う */
  image: Uint8Array | null;
}): Promise<FormRef> {
  const { formId, baseVersion, layout } = request;
  // 帳票IDはフォルダー名になるので、登録先の外を指す指定をここで断る
  if (!formIdSchema.safeParse(formId).success) throw new ReadError("FORM_INVALID", "帳票IDは、英小文字・数字・- で書いてください。");
  const latest = await latestVersion(formId);
  if (latest !== baseVersion) {
    throw new ReadError(
      "FORM_CONFLICT",
      baseVersion === null
        ? `帳票ID「${formId}」はすでに使われています。別の帳票IDにしてください。`
        : "この帳票は、ほかの画面で更新または削除されました。最初の画面から開き直してください。",
    );
  }
  if (baseVersion !== null) await loadLayout(formId); // 登録画面で作っていない帳票は上書きさせない

  const ref: FormRef = { formId, version: nextVersion(baseVersion) };
  const definition = buildDefinition(ref, layout);
  const { forms } = await listForms();
  const twin = forms.find((form) => form.definition.formId !== formId && areIndistinguishable(form.definition, definition));
  if (twin) {
    throw new ReadError(
      "FORM_CONFLICT",
      `見分ける条件が、登録済みの「${twin.definition.title}」と同じため区別できません。様式番号や事業所名など、違いが分かる文字も囲んでください。`,
    );
  }

  const image = await prepareBlankImage(request);
  const { width, height } = await sharp(image).metadata();
  const html = buildHtml(ref, layout, { width, height });
  const problems = findTemplateProblems({ definition, html });
  if (problems.length > 0) throw new ReadError("FORM_INVALID", "登録の内容に誤りがあります。", problems.join("\n"));

  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  await writeForm(ref, {
    "blank.jpg": image,
    "guide.jpg": await drawGuide(image, layout),
    "layout.json": json(layout),
    "definition.json": json(definition),
    "form.html": html,
  });
  return ref;
}

export async function deleteForm(formId: string): Promise<void> {
  await loadLayout(formId); // 登録画面で作った帳票だけを削除できる
  await rm(path.join(formsDir(), formId), { recursive: true });
}

async function prepareBlankImage({ formId, baseVersion, image }: { formId: string; baseVersion: string | null; image: Uint8Array | null }) {
  if (image) return Buffer.from((await preparePhoto(image)).base64, "base64");
  if (baseVersion !== null) return loadBlankImage(formId, baseVersion);
  throw new ReadError("PHOTO_MISSING", "見本の画像が送信されていません。");
}

/** 途中で失敗しても書きかけの版が残らないように、別の場所にそろえてから置き換える */
async function writeForm({ formId, version }: FormRef, files: Record<string, string | Buffer>): Promise<void> {
  const temporary = path.join(formsDir(), `.tmp-${randomUUID()}`);
  try {
    await mkdir(temporary, { recursive: true });
    await Promise.all(Object.entries(files).map(([name, content]) => writeFile(path.join(temporary, name), content)));
    await mkdir(path.join(formsDir(), formId), { recursive: true });
    await rename(temporary, path.join(formsDir(), formId, version));
  } catch (error) {
    // 同時に保存されて、同じ版が先にできていた
    if (["ENOTEMPTY", "EEXIST", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      throw new ReadError("FORM_CONFLICT", "帳票を保存できませんでした。ほかの画面で同時に保存されていないか確認して、もう一度保存してください。");
    }
    throw error;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function latestVersion(formId: string): Promise<string | null> {
  if (!formIdSchema.safeParse(formId).success) return null;
  const versions = (await listDir(formId)).filter((name) => versionSchema.safeParse(name).success);
  return versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1) ?? null;
}

/** 1.0 → 1.1 → 1.2 */
function nextVersion(base: string | null): string {
  return base === null ? "1.0" : base.replace(/\d+$/, (last) => String(Number(last) + 1));
}

async function listDir(...segments: string[]): Promise<string[]> {
  try {
    const entries = await readdir(path.join(/*turbopackIgnore: true*/ formsDir(), ...segments), { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
