import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { createAnthropicModel } from "../src/reader/models/anthropic";
import { readForm } from "../src/reader/read-form";
import type { FormLayout } from "../src/registration/layout";
import { deleteForm, listForms, loadFormTemplate, loadLayout, loadMockResponse, saveForm } from "../src/server/form-store";
import { loadSample, startFakeAnthropic } from "./helpers";

const formsDir = await mkdtemp(path.join(tmpdir(), "form-reader-"));
process.env.READER_FORMS_DIR = formsDir;
const api = await startFakeAnthropic(() => ({ text: '{"fields":[{"field_id":"state","status":"read","raw_text":"b","value":"悪い"}]}' }));
after(async () => {
  api.close();
  await rm(formsDir, { recursive: true });
});

const blank = await sharp({ create: { width: 700, height: 990, channels: 3, background: "white" } }).png().toBuffer();
const rect = { x: 0.1, y: 0.1, width: 0.3, height: 0.1 };
const layoutWith = (mark: string, label = "氏名"): FormLayout => ({
  title: `${mark}の帳票`,
  marks: [{ text: mark, rect }],
  fields: [
    { field: { id: "name", label, type: "text" }, rect: { ...rect, y: 0.3 } },
    {
      field: { id: "state", label: "状態", type: "choice", options: [{ id: "良い", label: "良い", code: "a" }, { id: "悪い", label: "悪い", code: "b" }] },
      rect: { ...rect, y: 0.5 },
      optionsRect: { ...rect, x: 0.6, y: 0.5 },
    },
  ],
});

test("登録するとテンプレート一式ができ、直すと新しい版になって前の版も残る", async () => {
  assert.deepEqual(await saveForm({ formId: "visit", baseVersion: null, layout: layoutWith("様式第7号"), image: blank }), { formId: "visit", version: "1.0" });
  assert.deepEqual((await readdir(path.join(formsDir, "visit/1.0"))).sort(), ["blank.jpg", "definition.json", "form.html", "guide.jpg", "layout.json"]);

  for (let minor = 1; minor <= 10; minor++) {
    const saved = await saveForm({ formId: "visit", baseVersion: `1.${minor - 1}`, layout: layoutWith("様式第7号", `氏名${minor}`), image: null });
    assert.equal(saved.version, `1.${minor}`);
  }
  const { forms, broken } = await listForms();
  assert.deepEqual(broken, []);
  assert.deepEqual(forms.map((form) => [form.definition.version, form.definition.fields[0].label, form.editable, form.hasSample]), [["1.10", "氏名10", true, false]]);
  assert.equal((await loadFormTemplate("visit", "1.0")).definition.fields[0].label, "氏名");
  assert.equal((await loadLayout("visit")).version, "1.10");
  const [first, last] = await Promise.all(["1.0", "1.10"].map((version) => readFile(path.join(formsDir, "visit", version, "blank.jpg"))));
  assert.ok(first.equals(last), "見本を変えなければ、画質を落とさずそのまま引き継ぐ");
});

test("登録した帳票は、番号付きの枠を描いた見本画像も一緒にAIへ渡して読み取る", async () => {
  const template = await loadFormTemplate("visit", "1.0");
  const model = createAnthropicModel({ apiKey: "k", modelId: "m", baseURL: api.url });
  const result = await readForm({ photo: await loadSample(), template, model });
  assert.equal(result.fields[1].value, "悪い");

  const content = api.requests.at(-1)!.body.messages[0].content;
  assert.deepEqual(content.map((block: { type: string }) => block.type), ["image", "text", "image", "text", "text"]);
  assert.match(content[1].text, /1: name（氏名）\n2: state（状態）/);
  assert.ok(content[3].text.includes(template.html.trim()));

  // 枠の線が赤く描かれていて、元の見本には描かれていない
  const redAt = async (image: Buffer) => {
    const [r, g] = await sharp(image).extract({ left: 140, top: 297, width: 1, height: 1 }).raw().toBuffer();
    return r - g > 60;
  };
  const guide = Buffer.from(content[2].source.data, "base64");
  assert.equal(await redAt(guide), true);
  assert.equal(await redAt(await readFile(path.join(formsDir, "visit/1.0/blank.jpg"))), false);

  await readForm({ photo: await loadSample(), template, model, includeTemplateHtml: false });
  const without = api.requests.at(-1)!.body.messages[0].content;
  assert.deepEqual(without, [content[0], content[4]], "比較用に見本を外すと、画像とHTMLの両方がなくなる");
});

test("使用中のID・古い版からの保存・区別できない条件・見本なしは断る", async () => {
  const save = (change: Partial<Parameters<typeof saveForm>[0]>) =>
    saveForm({ formId: "other", baseVersion: null, layout: layoutWith("様式第8号"), image: blank, ...change });
  await assert.rejects(save({ formId: "visit" }), { code: "FORM_CONFLICT", message: /すでに使われています/ });
  await assert.rejects(save({ formId: "visit", baseVersion: "1.0" }), { code: "FORM_CONFLICT", message: /更新または削除/ });
  await assert.rejects(save({ layout: layoutWith("様式第７号") }), { code: "FORM_CONFLICT", message: /「様式第7号の帳票」と同じ/ });
  await assert.rejects(save({ image: null }), { code: "PHOTO_MISSING" });
  await assert.rejects(save({ image: Buffer.from("%PDF-1.7") }), { code: "PHOTO_UNSUPPORTED" });
  for (const formId of ["../outside", "a/b", "..", "", "Visit"]) await assert.rejects(save({ formId }), { code: "FORM_INVALID" });
  assert.deepEqual(await readdir(formsDir), ["visit"], "断ったときは何も残さない");

  // 同時に保存されても、片方だけが残る
  const both = await Promise.allSettled([save({}), save({})]);
  assert.deepEqual(both.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.deepEqual((await readdir(formsDir)).sort(), ["other", "visit"]);
});

test("登録画面で作っていない帳票は、上書きも削除もできない。壊れた帳票はほかの帳票を妨げない", async () => {
  await mkdir(path.join(formsDir, "handmade/1.0"), { recursive: true });
  const definition = { formId: "handmade", version: "1.0", title: "手作り", fields: [{ id: "a", label: "A", type: "text" }] };
  await writeFile(path.join(formsDir, "handmade/1.0/definition.json"), JSON.stringify(definition));
  await assert.rejects(deleteForm("handmade"), { code: "TEMPLATE_NOT_FOUND" });
  await assert.rejects(saveForm({ formId: "handmade", baseVersion: "1.0", layout: layoutWith("様式第9号"), image: blank }), { code: "TEMPLATE_NOT_FOUND" });
  await mkdir(path.join(formsDir, "damaged/1.0"), { recursive: true });
  await writeFile(path.join(formsDir, "damaged/1.0/definition.json"), "{");

  const { forms, broken } = await listForms();
  assert.deepEqual(forms.map((form) => [form.definition.formId, form.editable]).sort(), [["handmade", false], ["other", true], ["visit", true]]);
  assert.deepEqual(broken, ["damaged 1.0"]);
});

test("モックの固定結果がない帳票は、全項目が要確認になる", async () => {
  const { fields } = JSON.parse(await loadMockResponse("visit", "1.0"));
  assert.deepEqual(fields.map((field: { field_id: string; status: string }) => [field.field_id, field.status]), [["name", "needs_review"], ["state", "needs_review"]]);
});

test("削除すると、すべての版が消える", async () => {
  await deleteForm("visit");
  await assert.rejects(loadFormTemplate("visit", "1.0"), { code: "TEMPLATE_NOT_FOUND" });
  for (const formId of ["visit", "..", "."]) await assert.rejects(deleteForm(formId), { code: "TEMPLATE_NOT_FOUND" });
});
