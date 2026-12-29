// src/server/form-store.ts の代わり。登録した帳票を、このページの保存場所に置く（囲った内容は db、見本の画像は assets）。
import { z } from "zod";
import definitionJson from "../forms/day-service-record/1.0/definition.json";
import builtInHtml from "../forms/day-service-record/1.0/form.html";
import { formDefinitionSchema, formIdSchema, type FormRef, type FormTemplate, versionSchema } from "../src/reader/definition";
import { ReadError } from "../src/reader/errors";
import { buildDefinition } from "../src/registration/generate";
import { guideSvg } from "../src/registration/guide-svg";
import { type FormLayout, formLayoutSchema } from "../src/registration/layout";
import { assertDistinguishable, assertFormId, buildForm, decideVersion } from "../src/registration/save-rules";
import type { RegisteredForm } from "../src/server/form-store";
import { type Assets, capability, type Database, errorCode } from "./claude";
import { toBlob, toJpeg, whiteCanvas } from "./image";
import { preparePhoto } from "./photo";

/** 最初から入っている帳票。画像は、ビルドのときにページと一緒に置く */
const BUILT_IN: RegisteredForm = { definition: formDefinitionSchema.parse(definitionJson), editable: false, hasSample: true };

const savedFormSchema = z.object({
  version: versionSchema,
  layout: formLayoutSchema,
  /** 未記入の見本の大きさと、assets のID */
  page: z.object({ width: z.number().positive(), height: z.number().positive() }),
  blank: z.string().regex(/^[\w-]+$/),
});
type SavedForm = z.infer<typeof savedFormSchema>;

const NOT_READY = "登録した帳票を確かめられませんでした。通信状態を確認して、ページを読み込み直してください。";
const WAIT_MS = 15_000;

/** 保存場所。db は読むだけなら誰でも、assets はこのページを編集できる人だけが使える */
async function openStore(): Promise<{ db: Database | null; assets: Assets | null }> {
  const [db, assets] = await withinTime(Promise.all([capability("db"), capability("assets")]));
  return { db, assets };
}

function withinTime<T>(work: Promise<T>): Promise<T> {
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new ReadError("INTERNAL", NOT_READY)), WAIT_MS));
  return Promise.race([work, timeout]);
}

export const builtInForms = (): RegisteredForm[] => [BUILT_IN];

/** 帳票を登録できないときは理由を、できるなら null を返す */
export async function findRegistrationProblem(): Promise<string | null> {
  try {
    const { db, assets } = await openStore();
    return db && assets ? null : "この画面では、新しい帳票を登録できません（登録できるのは、このページの持ち主と編集者です）。";
  } catch {
    return NOT_READY;
  }
}

export async function listForms(): Promise<{ forms: RegisteredForm[]; broken: string[] }> {
  const { db } = await openStore();
  const docs = db ? (await withinTime(db.collection("forms").get()).catch(rethrowAs(NOT_READY))).docs : [];
  const forms = [BUILT_IN];
  const broken: string[] = [];
  for (const doc of docs) {
    const saved = parseSaved(doc.id, doc.data());
    if (saved) forms.push({ definition: buildDefinition({ formId: doc.id, version: saved.version }, saved.layout), editable: true, hasSample: false });
    else broken.push(doc.id);
  }
  return { forms: forms.sort((a, b) => a.definition.title.localeCompare(b.definition.title, "ja")), broken: broken.sort() };
}

export async function loadFormTemplate(formId: string, version: string): Promise<FormTemplate> {
  if (isBuiltIn(formId)) return { definition: BUILT_IN.definition, html: builtInHtml };
  const saved = await loadSaved(formId);
  if (!saved || saved.version !== version) throw notFound();
  const { definition, html } = buildForm({ formId, version }, saved.layout, saved.page);
  return { definition, html, guideImage: await drawGuide(await loadBlank(saved.blank), saved.layout) };
}

export async function loadLayout(formId: string): Promise<{ version: string; layout: FormLayout; imageUrl: string }> {
  const saved = await loadSaved(formId);
  if (!saved) throw notFound();
  return { version: saved.version, layout: saved.layout, imageUrl: blankUrl(saved.blank) };
}

export async function loadSamplePhoto(): Promise<Buffer> {
  return new Uint8Array(await (await fetchFile("sample.jpg")).arrayBuffer()) as Buffer;
}

/** 未記入の帳票の画像。印刷して書き込むために使う */
export async function loadBlankImage(formId: string): Promise<Blob> {
  if (isBuiltIn(formId)) return fetchFile("blank.jpg");
  const saved = await loadSaved(formId);
  if (!saved) throw notFound();
  return loadBlank(saved.blank);
}

export async function saveForm(request: {
  formId: string;
  baseVersion: string | null;
  layout: FormLayout;
  image: Uint8Array | null;
}): Promise<FormRef> {
  const { formId, baseVersion, layout } = request;
  assertFormId(formId);
  const { db, assets } = await openEditableStore();
  const current = isBuiltIn(formId) ? null : await loadSaved(formId);
  const latest = isBuiltIn(formId) ? BUILT_IN.definition.version : (current?.version ?? null);
  const ref: FormRef = { formId, version: decideVersion(formId, latest, baseVersion) };
  assertDistinguishable(buildDefinition(ref, layout), (await listForms()).forms.map((form) => form.definition));

  const image = request.image && (await preparePhoto(request.image));
  if (!image && !current) throw new ReadError("PHOTO_MISSING", "見本の画像が送信されていません。");
  const page = image ? { width: image.width, height: image.height } : current!.page;
  buildForm(ref, layout, page); // 読み取りに使えない内容なら、保存する前に断る

  const blank = image ? (await assets.upload(toBlob(image)).catch(rethrowSave)).id : current!.blank;
  // 値が undefined の項目は保存できないので、JSONにして落とす
  const saved = JSON.parse(JSON.stringify({ version: ref.version, layout, page, blank })) as SavedForm;
  await db.doc(`forms/${formId}`).set(saved).catch(rethrowSave);
  if (current && current.blank !== blank) await assets.delete(current.blank).catch(() => undefined);
  return ref;
}

export async function deleteForm(formId: string): Promise<void> {
  const { db, assets } = await openEditableStore();
  const saved = await loadSaved(formId);
  await db.doc(`forms/${formId}`).delete().catch(rethrowSave);
  if (saved) await assets.delete(saved.blank).catch(() => undefined);
}

const isBuiltIn = (formId: string) => formId === BUILT_IN.definition.formId;
const notFound = () => new ReadError("TEMPLATE_NOT_FOUND", "指定された帳票ID・版は登録されていません。");

async function openEditableStore(): Promise<{ db: Database; assets: Assets }> {
  const { db, assets } = await openStore();
  if (!db || !assets) throw new ReadError("CONFIG_INVALID", "この画面では、帳票を保存できません。");
  return { db, assets };
}

async function loadSaved(formId: string): Promise<SavedForm | null> {
  if (!formIdSchema.safeParse(formId).success) return null;
  const { db } = await openStore();
  if (!db) return null;
  const doc = await withinTime(db.doc(`forms/${formId}`).get()).catch(rethrowAs(NOT_READY));
  if (!doc.exists) return null;
  const saved = parseSaved(formId, doc.data());
  if (!saved) throw new ReadError("TEMPLATE_INVALID", "帳票の登録内容に誤りがあります。");
  return saved;
}

/** 保存場所の中身は、ほかの人や別の版のページが書いたものかもしれないので、形を確かめてから使う */
function parseSaved(formId: string, data: unknown): SavedForm | null {
  const saved = savedFormSchema.safeParse(data);
  return saved.success && formIdSchema.safeParse(formId).success ? saved.data : null;
}

const blankUrl = (assetId: string) => `/_blob/${assetId}`;

const loadBlank = (assetId: string) => fetchFile(blankUrl(assetId));

async function fetchFile(url: string): Promise<Blob> {
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) throw new ReadError("INTERNAL", "見本の画像を読み込めませんでした。通信状態を確認して、もう一度やり直してください。");
  return response.blob();
}

async function drawGuide(blank: Blob, layout: FormLayout): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blank);
  const { width, height } = bitmap;
  const { canvas, context } = whiteCanvas(width, height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const overlay = new Image();
  overlay.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(guideSvg(layout, { width, height }))}`;
  await overlay.decode();
  context.drawImage(overlay, 0, 0);
  return new Uint8Array(await (await toJpeg(canvas, 0.88)).arrayBuffer());
}

function rethrowAs(message: string) {
  return (error: unknown): never => {
    throw error instanceof ReadError ? error : new ReadError("INTERNAL", message, errorCode(error));
  };
}

function rethrowSave(error: unknown): never {
  const full = ["quota_exceeded", "quota_or_state"].includes(errorCode(error));
  throw new ReadError(
    "INTERNAL",
    full ? "保存場所がいっぱいです。使っていない帳票を削除してから、もう一度登録してください。" : "保存できませんでした。通信状態を確認して、もう一度やり直してください。",
    errorCode(error),
  );
}
