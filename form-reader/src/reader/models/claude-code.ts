// このPCでログイン済みの Claude Code に読み取らせる。APIキーの代わりに、ログイン中のアカウントの使用量を使う。
// 起動した本人が自分のPCで動作を確かめるための接続方法で、ほかの人に使わせる用途には anthropic を使う。
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { ReadError } from "../errors";
import type { ModelInput } from "../prompt";
import type { AiUsage } from "../types";
import { cancelled, fromStatus, incomplete, refused, timedOut } from "./failure";
import type { FormReadingModel } from "./model";

const TIMEOUT_MS = 180_000;

// APIキーがあると、Claude Code はログイン中のアカウントよりそちらを優先し、API料金がかかる。
// 接続先の変更も、ログイン情報が別のサーバーへ送られるので引き継がない。
const API_VARIABLES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"];

export function createClaudeCodeModel(config: {
  /** Claude Code の起動方法。最初の要素が実行ファイル */
  command: string[];
  modelId: string;
}): FormReadingModel {
  return {
    mode: "claude-code",
    modelId: config.modelId,
    async read(input, { signal }) {
      const { stdout, stderr } = await run([...config.command, ...toArguments(config.modelId, input)], toMessage(input), signal);
      const events = parseEvents(stdout);
      const result = events.findLast((event) => event.type === "result");
      if (!result) {
        throw new ReadError(
          "CONFIG_INVALID",
          "Claude Code を実行できませんでした。ターミナルで claude update を実行して、最新版にしてください。",
          stderr.trim().slice(0, 500) || undefined,
        );
      }
      assertUsesAccount(events);
      if (result.stop_reason === "refusal") throw refused();
      if (result.is_error) throw toReadError(result, events);
      if (!result.structured_output) throw incomplete(`${result.subtype} / stop_reason: ${result.stop_reason}`);
      return { text: JSON.stringify(result.structured_output), usage: toUsage(result, events) };
    },
  };
}

/** Claude Code が出力する行のうち、ここで使う部分 */
interface ClaudeCodeEvent {
  type: string;
  subtype?: string;
  // system / init
  apiKeySource?: string;
  // rate_limit_event。resetsAt は秒単位の時刻
  rate_limit_info?: {
    status?: string;
    resetsAt?: number;
    unifiedWindows?: Record<string, { utilization: number; resetsAt: number } | undefined>;
  };
  // result
  is_error?: boolean;
  api_error_status?: number | null;
  stop_reason?: string | null;
  result?: string;
  structured_output?: unknown;
  modelUsage?: Record<
    string,
    { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number }
  >;
}

function toArguments(modelId: string, input: ModelInput): string[] {
  return [
    ...["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
    ...["--model", modelId, "--effort", "medium", "--system-prompt", input.system, "--json-schema", JSON.stringify(input.outputSchema)],
    // 読み取りだけをさせる。写真に指示が書かれていても、ファイルの操作やコマンドの実行はできない
    ...["--tools", "", "--strict-mcp-config"],
    // 個人の設定や CLAUDE.md を混ぜず、写真と読み取り値を会話の履歴に残さない
    ...["--safe-mode", "--setting-sources", "", "--no-session-persistence"],
  ];
}

function toMessage(input: ModelInput): string {
  const content = input.parts.map((part) =>
    part.type === "text"
      ? { type: "text", text: part.text }
      : { type: "image", source: { type: "base64", media_type: part.photo.mediaType, data: part.photo.base64 } },
  );
  return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
}

function run([file, ...args]: string[], message: string, signal?: AbortSignal): Promise<{ stdout: string; stderr: string }> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !API_VARIABLES.includes(name.toUpperCase())));
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: tmpdir(),
      // 写真は毎回違うので、使い回すための保存（キャッシュ）は使用量が増えるだけになる
      env: { ...env, DISABLE_PROMPT_CACHING: "1" } as unknown as NodeJS.ProcessEnv,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (signal?.aborted) reject(cancelled());
      else if (timeout.aborted) reject(timedOut());
      else {
        reject(
          new ReadError(
            "CONFIG_INVALID",
            "Claude Code が見つかりません。インストールするか、サーバーの READER_CLAUDE_PATH に実行ファイルの場所を設定してください。",
            error.code,
          ),
        );
      }
    });
    child.on("close", () => resolve({ stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") }));
    child.stdin.on("error", () => {}); // 受け取る前に終了したときは、close で理由を伝える
    child.stdin.end(message);
  });
}

function parseEvents(stdout: string): ClaudeCodeEvent[] {
  return stdout.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as ClaudeCodeEvent];
    } catch {
      return [];
    }
  });
}

/** Claude Code が API の契約でログインされていると、API料金がかかる。気づかずに使い続けないように止める */
function assertUsesAccount(events: ClaudeCodeEvent[]) {
  const source = events.find((event) => event.subtype === "init")?.apiKeySource;
  if (!source || source === "none" || source === "oauth") return;
  throw new ReadError(
    "CONFIG_INVALID",
    "Claude Code が API の契約で動いているため、読み取りを止めました。ターミナルで claude を開き、/login で Claude のアカウントにログインし直してください。",
    `apiKeySource: ${source}`,
  );
}

function toReadError(result: ClaudeCodeEvent, events: ClaudeCodeEvent[]): ReadError {
  const detail = result.result ?? result.subtype ?? "";
  const limit = events.findLast((event) => event.rate_limit_info?.status === "rejected")?.rate_limit_info;
  if (limit) {
    const reset = limit.resetsAt ? `${formatTime(limit.resetsAt)} に回復します。` : "";
    return new ReadError("AI_BUSY", `ログイン中のアカウントの使用量が上限に達しています。${reset}`, detail);
  }
  if (!result.api_error_status) return incomplete(detail);
  return fromStatus(
    result.api_error_status,
    "Claude Code がログインしていません。ターミナルで claude を開いて /login でログインしてください。",
    detail,
  );
}

function toUsage(result: ClaudeCodeEvent, events: ClaudeCodeEvent[]): AiUsage {
  const models = Object.values(result.modelUsage ?? {});
  const windows = events.findLast((event) => event.rate_limit_info?.unifiedWindows)?.rate_limit_info?.unifiedWindows;
  return {
    inputTokens: models.reduce((sum, model) => sum + model.inputTokens + model.cacheReadInputTokens + model.cacheCreationInputTokens, 0),
    outputTokens: models.reduce((sum, model) => sum + model.outputTokens, 0),
    plan: (["five_hour", "seven_day"] as const).flatMap((name) => {
      const window = windows?.[name];
      return window ? [{ name, used: window.utilization, resetsAt: new Date(window.resetsAt * 1000).toISOString() }] : [];
    }),
  };
}

function formatTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}
