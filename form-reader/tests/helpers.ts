import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { FormTemplate } from "../src/reader/definition";
import { DEFAULT_FORM, loadFormTemplate } from "../src/server/form-store";

export const SAMPLES_DIR = `forms/${DEFAULT_FORM.formId}/${DEFAULT_FORM.version}/samples`;

export const loadDefaultTemplate = (): Promise<FormTemplate> =>
  loadFormTemplate(DEFAULT_FORM.formId, DEFAULT_FORM.version);

export const loadSample = () => readFile(`${SAMPLES_DIR}/sample-01.jpg`);

export async function loadExpected(): Promise<Record<string, string | number | null>> {
  return JSON.parse(await readFile(`${SAMPLES_DIR}/sample-01.expected.json`, "utf8")).values;
}

export interface FakeReply {
  status?: number;
  text?: string;
  stopReason?: string;
  delayMs?: number;
}

/** Anthropic の Messages API の代わりに応答するサーバー。受け取ったリクエストを記録する。 */
export async function startFakeAnthropic(reply: (requestNumber: number) => FakeReply) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const requests: { path: string; headers: IncomingMessage["headers"]; body: any }[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({
      path: request.url ?? "",
      headers: request.headers,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    });
    const { status = 200, text, stopReason = "end_turn", delayMs = 0 } = reply(requests.length);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const body =
      status === 200
        ? {
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: "test-model",
            content: text === undefined ? [] : [{ type: "text", text }],
            stop_reason: stopReason,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }
        : { type: "error", error: { type: "test_error", message: "テスト用のエラー" } };
    response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
