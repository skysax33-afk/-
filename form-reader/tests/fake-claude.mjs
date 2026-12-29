// Claude Code の代わりに応答するコマンド。受け取った内容を FAKE_CLAUDE_LOG のファイルに1行ずつ書き足す。
// 決まった応答をさせるときは、FAKE_CLAUDE に JSON で { events, stderr, delayMs } を渡す。
// 省略時は、帳票の条件をすべて見つけ、読み取りには「通所介護 利用記録」の固定結果を返す。
import { appendFileSync, readFileSync } from "node:fs";
import { text } from "node:stream/consumers";

const { message } = JSON.parse(await text(process.stdin));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(ANTHROPIC|DISABLE_PROMPT)_/.test(name)));
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args: process.argv.slice(2), env, message })}\n`);

const reply = process.env.FAKE_CLAUDE ? JSON.parse(process.env.FAKE_CLAUDE) : { events: answer() };
await new Promise((resolve) => setTimeout(resolve, reply.delayMs ?? 0));
if (reply.stderr) process.stderr.write(reply.stderr);
for (const event of reply.events ?? []) console.log(JSON.stringify(event));

function answer() {
  const conditions = message.content.at(-1).text.match(/<conditions>([\s\S]*)<\/conditions>/);
  const output = conditions
    ? { conditions: JSON.parse(conditions[1]).map(({ id, text }) => ({ id, seen_text: text })) }
    : JSON.parse(readFileSync(new URL("../forms/day-service-record/1.0/mock-response.json", import.meta.url), "utf8"));
  const model = { inputTokens: conditions ? 3000 : 9000, cacheReadInputTokens: 200, cacheCreationInputTokens: 30, outputTokens: 500 };
  return [
    { type: "system", subtype: "init", apiKeySource: "none" },
    {
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed",
        unifiedWindows: { five_hour: { utilization: 0.06, resetsAt: 1798527600 }, seven_day: { utilization: 0.415, resetsAt: 1799017200 } },
      },
    },
    { type: "result", subtype: "success", is_error: false, stop_reason: "tool_use", structured_output: output, modelUsage: { "test-model": model } },
  ];
}
