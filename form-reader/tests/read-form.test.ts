import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createAnthropicModel } from "../src/reader/models/anthropic";
import { readForm } from "../src/reader/read-form";
import { createModel, describeReader } from "../src/server/config";
import { loadMockResponse } from "../src/server/form-store";
import { type FakeReply, loadDefaultTemplate, loadSample, startFakeAnthropic } from "./helpers";

const template = await loadDefaultTemplate();
const photo = await loadSample();
const goodText = await loadMockResponse(template.definition.formId, template.definition.version);

let reply: FakeReply = {};
const api = await startFakeAnthropic(() => reply);
after(() => api.close());
const model = createAnthropicModel({ apiKey: "test-key", modelId: "test-model", baseURL: api.url });

async function send(next: FakeReply, includeTemplateHtml?: boolean) {
  reply = next;
  const result = await readForm({ photo, template, model, includeTemplateHtml });
  return { result, request: api.requests.at(-1)! };
}

test("写真（画像）と未記入HTML（テキスト）と項目定義を、同じリクエストで送る", async () => {
  const { result, request } = await send({ text: goodText });
  assert.equal(request.path, "/v1/messages");
  assert.equal(request.body.messages.length, 1);
  const [image, html, fields] = request.body.messages[0].content;
  assert.equal(image.type, "image");
  assert.equal(image.source.media_type, "image/jpeg");
  assert.ok(html.text.includes(template.html.trim()), "登録済みHTMLのソースがそのまま入る");
  for (const field of template.definition.fields) assert.ok(fields.text.includes(`"id": "${field.id}"`));
  assert.equal(request.body.output_config.format.type, "json_schema");
  assert.deepEqual(result.reader, { mode: "anthropic", modelId: "test-model", templateHtml: true });
  assert.deepEqual(result.usage, { inputTokens: 1230, outputTokens: 400 });
});

test("HTMLなしにすると、HTMLのブロックだけが消え、ほかの入力は変わらない", async () => {
  const withHtml = (await send({ text: goodText }, true)).request.body;
  const { result, request } = await send({ text: goodText }, false);
  assert.equal(result.reader.templateHtml, false);
  const expected = structuredClone(withHtml);
  expected.messages[0].content.splice(1, 1);
  assert.deepEqual(request.body, expected);
});

test("接続先のエラーを種類ごとに日本語で返す", async () => {
  const cases: [FakeReply, string][] = [
    [{ status: 400 }, "AI_REJECTED"],
    [{ status: 401 }, "CONFIG_INVALID"],
    [{ status: 404 }, "CONFIG_INVALID"],
    [{ status: 429 }, "AI_BUSY"],
    [{ status: 529 }, "AI_BUSY"],
    [{ status: 500 }, "AI_UNAVAILABLE"],
    [{ text: goodText, stopReason: "refusal" }, "AI_REFUSED"],
    [{ text: '{"fields":[', stopReason: "max_tokens" }, "AI_RESPONSE_INVALID"],
    [{ stopReason: "schema_enforcement_failed" }, "AI_RESPONSE_INVALID"],
    [{ text: "すみません、読めません" }, "AI_RESPONSE_INVALID"],
  ];
  for (const [next, code] of cases) await assert.rejects(send(next), { name: "ReadError", code }, JSON.stringify(next));

  const offline = createAnthropicModel({ apiKey: "k", modelId: "m", baseURL: "http://127.0.0.1:9" });
  await assert.rejects(readForm({ photo, template, model: offline }), { code: "AI_UNAVAILABLE" });
});

test("HTMLと項目定義が食い違うテンプレートは、AIに送る前に止める", async () => {
  const before = api.requests.length;
  const broken = { ...template, html: template.html.replace('data-field-id="notes"', 'data-field-id="memo"') };
  await assert.rejects(readForm({ photo, template: broken, model }), { code: "TEMPLATE_INVALID" });
  assert.equal(api.requests.length, before);
});

test("設定: 既定はモック。実モデルは足りない設定名を伝える", async () => {
  assert.equal(describeReader({}).mode, "mock");
  assert.equal(describeReader({ READER_TEMPLATE_HTML: "off" }).templateHtml, false);
  assert.match(describeReader({ READER_MODE: "anthropic" }).problem!, /ANTHROPIC_API_KEY、READER_MODEL_ID/);
  assert.match(describeReader({ READER_MODE: "real" }).problem!, /READER_MODE/);
  await assert.rejects(createModel(template.definition, { READER_MODE: "anthropic", READER_MODEL_ID: "m" }), {
    code: "CONFIG_INVALID",
    message: /ANTHROPIC_API_KEY/,
  });

  const mock = await createModel(template.definition, {});
  const result = await readForm({ photo, template, model: mock });
  assert.deepEqual(result.reader, { mode: "mock", modelId: null, templateHtml: true });
  assert.equal(result.usage, null);
});
