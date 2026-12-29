import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import type { FieldReading } from "../src/reader/types";
import { classify } from "../src/review/compare";
import { DEFAULT_FORM, loadMockResponse } from "../src/server/form-store";
import { startFakeAnthropic } from "./helpers";

const reading = (status: FieldReading["status"], value: FieldReading["value"]): FieldReading => ({
  id: "x", status, value, rawText: null, reason: null,
});

test("正解・不一致・空欄の誤認・要確認を分ける（0 と空欄は別）", () => {
  assert.equal(classify(reading("read", 0), 0), "正解");
  assert.equal(classify(reading("blank", null), null), "正解");
  assert.equal(classify(reading("read", 8), 0), "不一致");
  assert.equal(classify(reading("blank", null), 0), "空欄の誤認");
  assert.equal(classify(reading("read", 0), null), "空欄の誤認");
  assert.equal(classify(reading("needs_review", null), null), "要確認");
});

const run = (env: Record<string, string>) =>
  promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/compare.ts"], { env: { ...process.env, ...env } });

test("比較スクリプト: HTMLあり・なしを1回ずつ送り、項目ごとの表を出す", async () => {
  const text = await loadMockResponse(DEFAULT_FORM.formId, DEFAULT_FORM.version);
  const api = await startFakeAnthropic(() => ({ text }));
  try {
    const { stdout } = await run({
      READER_MODE: "anthropic", READER_MODEL_ID: "test-model", ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: api.url,
    });
    const withHtml = api.requests.map((request) => request.body.messages[0].content.length).sort();
    assert.deepEqual(withHtml, [2, 3]);
    assert.match(stdout, /\| 項目 \| 正解データ \| HTMLあり \| HTMLなし \|/);
    assert.match(stdout, /\| 食事（副食） \| 0 \| 正解 \| 正解 \|/);
    assert.match(stdout, /\| 血圧（下） \| 78 \| 要確認（7） \| 要確認（7） \|/);
    assert.match(stdout, /\| \*\*正解の件数\*\* \|  \| 9 \| 9 \|/);
    assert.match(stdout, /\| 入力トークン \|  \| 1,230 \| 1,230 \|/);
  } finally {
    api.close();
  }
});

test("比較スクリプト: モックでは実行しない", async () => {
  await assert.rejects(run({ READER_MODE: "mock" }), /モックは写真もHTMLも見ない/);
});
