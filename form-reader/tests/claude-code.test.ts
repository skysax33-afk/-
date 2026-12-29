import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createClaudeCodeModel } from "../src/reader/models/claude-code";
import { readForm } from "../src/reader/read-form";
import { createModel, describeReader } from "../src/server/config";
import { assertAccountOwner } from "../src/server/http";
import { loadDefaultTemplate, loadSample } from "./helpers";

const template = await loadDefaultTemplate();
const photo = await loadSample();
const directory = await mkdtemp(path.join(tmpdir(), "form-reader-"));
after(() => rm(directory, { recursive: true }));

const FAKE = path.resolve("tests/fake-claude.mjs");
const env = { READER_MODE: "claude-code", READER_MODEL_ID: "test-model", READER_CLAUDE_PATH: FAKE };

/** 偽の Claude Code に、決まった出力をさせて読み取る */
async function readWith(reply: object, signal?: AbortSignal) {
  process.env.FAKE_CLAUDE = JSON.stringify(reply);
  try {
    return await readForm({ photo, template, model: await createModel(template.definition, env), signal });
  } finally {
    delete process.env.FAKE_CLAUDE;
  }
}

test("Claude Code: 道具・個人設定・履歴なしで写真と見本を渡し、使用量とプランの枠を返す", async () => {
  const log = path.join(directory, "log.jsonl");
  Object.assign(process.env, { FAKE_CLAUDE_LOG: log, ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" });
  const result = await readForm({ photo, template, model: await createModel(template.definition, env) }).finally(() => {
    for (const name of ["FAKE_CLAUDE_LOG", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]) delete process.env[name];
  });
  assert.deepEqual(result.reader, { mode: "claude-code", modelId: "test-model", templateHtml: true });
  assert.equal(result.fields.find((field) => field.id === "meal_side")!.value, 0);
  assert.deepEqual(result.usage, {
    inputTokens: 9230,
    outputTokens: 500,
    plan: [
      { name: "five_hour", used: 0.06, resetsAt: "2026-12-29T07:00:00.000Z" },
      { name: "seven_day", used: 0.415, resetsAt: "2027-01-03T23:00:00.000Z" },
    ],
  });

  const { args, env: received, message } = JSON.parse(await readFile(log, "utf8"));
  const valueOf = (name: string) => args[args.indexOf(name) + 1];
  assert.equal(valueOf("--model"), "test-model");
  assert.equal(valueOf("--tools"), "");
  assert.equal(valueOf("--setting-sources"), "");
  assert.ok(args.includes("--no-session-persistence") && args.includes("--safe-mode") && args.includes("--strict-mcp-config"));
  assert.match(valueOf("--system-prompt"), /書き写します/);
  assert.equal(JSON.parse(valueOf("--json-schema")).required[0], "fields");
  assert.deepEqual(received, { DISABLE_PROMPT_CACHING: "1" }, "APIキーと接続先は引き継がない");
  assert.deepEqual(message.content.map((block: { type: string }) => block.type), ["image", "text", "text"]);
  assert.ok(message.content[1].text.includes(template.html.trim()));
});

test("Claude Code: 失敗の理由と直し方を伝える", async () => {
  const failed = (extra: object) => ({ type: "result", subtype: "success", is_error: true, stop_reason: "stop_sequence", ...extra });
  const cases: [object, string, RegExp][] = [
    [{ events: [failed({ api_error_status: 401, result: "Not logged in" })] }, "CONFIG_INVALID", /ログインしていません/],
    [{ events: [failed({ api_error_status: 404 })] }, "CONFIG_INVALID", /READER_MODEL_ID/],
    [{ events: [failed({ api_error_status: 529 })] }, "AI_BUSY", /混み合って/],
    [
      { events: [{ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1798527600 } }, failed({ api_error_status: 429 })] },
      "AI_BUSY",
      /上限に達しています。12\/\d+ .*に回復します/,
    ],
    [{ events: [failed({ subtype: "error_max_structured_output_retries" })] }, "AI_RESPONSE_INVALID", /途中で終わった/],
    [{ events: [failed({ stop_reason: "refusal" })] }, "AI_REFUSED", /断りました/],
    [{ events: [{ type: "result", subtype: "success", is_error: false, stop_reason: "end_turn" }] }, "AI_RESPONSE_INVALID", /途中で終わった/],
    [
      {
        events: [
          { type: "system", subtype: "init", apiKeySource: "/login managed key" },
          { type: "result", subtype: "success", is_error: false, structured_output: { fields: [] } },
        ],
      },
      "CONFIG_INVALID",
      /API の契約で動いている/,
    ],
    [{ stderr: "error: unknown option '--safe-mode'" }, "CONFIG_INVALID", /claude update/],
  ];
  for (const [reply, code, message] of cases) await assert.rejects(readWith(reply), { name: "ReadError", code, message }, JSON.stringify(reply));

  const missing = createClaudeCodeModel({ command: [path.join(directory, "no-claude")], modelId: "m" });
  await assert.rejects(readForm({ photo, template, model: missing }), { code: "CONFIG_INVALID", message: /見つかりません/ });
});

test("Claude Code: 中止すると、すぐに止まる", async () => {
  const started = Date.now();
  await assert.rejects(readWith({ delayMs: 20_000 }, AbortSignal.timeout(300)), { code: "CANCELLED" });
  assert.ok(Date.now() - started < 5000);
});

test("Claude Code: アプリを起動したPCのブラウザからだけ使える", () => {
  const from = (host: string) => new Request("http://localhost/api/read", { headers: { host } });
  for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) assertAccountOwner(from(host), "claude-code");
  for (const host of ["192.168.1.10:3000", "localhost.example.com"]) {
    assert.throws(() => assertAccountOwner(from(host), "claude-code"), { code: "THIS_COMPUTER_ONLY" });
  }
  assertAccountOwner(from("192.168.1.10:3000"), "anthropic");
  assert.match(describeReader({ READER_MODE: "claude-code" }).problem!, /READER_MODEL_ID/);
});
