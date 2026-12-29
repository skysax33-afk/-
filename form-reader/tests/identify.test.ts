import assert from "node:assert/strict";
import { after, test } from "node:test";
import { areIndistinguishable, buildIdentifyInput, collectConditions, identifyForm, matchForms } from "../src/reader/identify";
import { createAnthropicModel } from "../src/reader/models/anthropic";
import { loadSample, startFakeAnthropic } from "./helpers";

const form = (formId: string, ...marks: string[]) => ({ formId, version: "1.0", title: formId, marks });
const day = form("day", "通所介護 利用記録");
const visit7 = form("visit7", "様式第7号", "訪問時 健康観察票");
const visit8 = form("visit8", "様式第8号", "訪問時 健康観察票");
const forms = [visit7, visit8, day];

/** 写真に印刷されている文字を決めて、どの帳票に絞られるかを調べる */
const matchWith = (candidates: typeof forms, ...printed: string[]) => matchForms(candidates, (mark) => printed.includes(mark));

test("条件がすべて見つかった帳票に絞り、一部だけなら絞らない", () => {
  assert.deepEqual(matchWith(forms, "通所介護 利用記録").match, { formId: "day", version: "1.0" });
  assert.equal(matchWith(forms, "様式第8号", "訪問時 健康観察票").match?.formId, "visit8");

  const partial = matchWith(forms, "訪問時 健康観察票");
  assert.equal(partial.match, null);
  assert.deepEqual(partial.candidates.map((candidate) => candidate.formId), ["visit7", "visit8", "day"]);
  assert.deepEqual(partial.candidates[0], { formId: "visit7", version: "1.0", title: "visit7", found: ["訪問時 健康観察票"], missing: ["様式第7号"] });

  assert.equal(matchWith(forms).match, null, "どれにも合わない");
  assert.equal(matchWith([day, visit7], "通所介護 利用記録", "様式第7号", "訪問時 健康観察票").match, null, "2つの帳票に合う");
  assert.equal(matchWith([form("unmarked")]).match, null, "条件のない帳票は自動では選ばない");
});

test("片方の条件がもう片方に含まれるときは、詳しいほうを採る", () => {
  const short = form("short", "利用記録");
  assert.equal(matchWith([short, day], "利用記録", "通所介護 利用記録").match?.formId, "day");
  assert.equal(matchWith([short, day], "利用記録").match?.formId, "short");
});

test("条件が同じ帳票は、空白や全角・半角の違いがあっても区別できないとみなす", () => {
  assert.ok(areIndistinguishable(visit7, form("copy", "訪問時健康観察票", "様式第７号")));
  assert.ok(!areIndistinguishable(visit7, visit8));
  assert.ok(!areIndistinguishable(day, form("short", "利用記録")));
});

const answers: Record<string, string> = {};
let raw: string | null = null;
const api = await startFakeAnthropic(() => ({
  text: raw ?? JSON.stringify({ conditions: Object.entries(answers).map(([id, seen_text]) => ({ id, seen_text })) }),
}));
after(() => api.close());
const model = createAnthropicModel({ apiKey: "test-key", modelId: "test-model", baseURL: api.url });
const photo = await loadSample();

async function identifyWith(next: Record<string, string>) {
  for (const id of Object.keys(answers)) delete answers[id];
  Object.assign(answers, next);
  return identifyForm({ photo, forms, model });
}

test("写真とすべての帳票の条件を1回のリクエストで送り、書き写された文字で判定する", async () => {
  const conditions = collectConditions(forms);
  assert.deepEqual(conditions.map((condition) => condition.text), ["様式第7号", "訪問時 健康観察票", "様式第8号", "通所介護 利用記録"]);

  const result = await identifyWith({ c1: "", c2: "訪問時　健康観察票", c3: "様式第８号", c4: "" });
  assert.equal(result.match?.formId, "visit8");
  assert.equal(api.requests.length, 1);
  const [image, text] = api.requests[0].body.messages[0].content;
  assert.equal(image.type, "image");
  for (const condition of conditions) assert.ok(text.text.includes(condition.text));
  assert.deepEqual(api.requests[0].body.output_config.format.schema, buildIdentifyInput({ mediaType: "image/jpeg", base64: "", width: 0, height: 0 }, conditions).outputSchema);
});

test("似ているが違う文字や、返ってこなかった条件は、見つからなかったことにする", async () => {
  // 「第7号」の欄に、実際に印刷されている「第8号」が書き写された
  const similar = await identifyWith({ c1: "様式第8号", c2: "訪問時 健康観察票", c3: "様式第8号", c4: "通所介護 記録" });
  assert.equal(similar.match?.formId, "visit8");
  assert.equal((await identifyWith({ c2: "訪問時 健康観察票" })).match, null);
});

test("返却が使えないときはエラーにし、条件が1つもなければAIを呼ばない", async () => {
  raw = "わかりません";
  await assert.rejects(identifyWith({}), { code: "AI_RESPONSE_INVALID" });
  raw = null;
  const before = api.requests.length;
  assert.equal((await identifyForm({ photo, forms: [form("unmarked")], model })).match, null);
  assert.equal(api.requests.length, before);
});
