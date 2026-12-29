// claude.ai の代わりに web/dist/ を開く。ページに用意される機能（window.claude）は偽物で、保存した内容はこのプロセスの中に持つ。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Browser, BrowserContextOptions, Page } from "playwright";

export interface SampleRequest {
  prompt: string;
  images: Buffer[];
  modelTier?: string;
  cache?: boolean;
}

/** AIの返事。error は claude.ai が返すエラーの code */
export type SampleReply = { value: unknown } | { error: string; reason?: string };

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".wasm": "application/wasm" };
// 外部への通信や、文字列からのスクリプト実行ができない状態で動くことを確かめる
const POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src data:; connect-src 'self'";

export async function startClaudePage(answer: (request: SampleRequest) => SampleReply | Promise<SampleReply>, dist = "web/dist") {
  const documents = new Map<string, Record<string, unknown>>();
  const assets = new Map<string, Buffer>();
  const downloads: { filename: string; data: Buffer }[] = [];
  const requests: SampleRequest[] = [];

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    const blob = pathname.startsWith("/_blob/") ? assets.get(pathname.slice("/_blob/".length)) : undefined;
    const file = pathname === "/" ? "index.html" : path.normalize(decodeURIComponent(pathname)).replace(/^[/\\]+/, "");
    const content = blob ?? (await readFile(path.join(dist, file)).catch(() => null));
    if (!content || file.startsWith("..")) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": blob ? "image/jpeg" : (TYPES[path.extname(file)] ?? "application/octet-stream"), "content-security-policy": POLICY });
    response.end(content);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

  /** ページの偽の機能から呼ばれる */
  const handlers: Record<string, (...args: never[]) => unknown> = {
    get: (key: string) => documents.get(key) ?? null,
    list: (collection: string) => [...documents].filter(([key]) => key.startsWith(`${collection}/`)).map(([key, data]) => ({ id: key.slice(collection.length + 1), data })),
    set: (key: string, data: Record<string, unknown>) => void documents.set(key, data),
    remove: (key: string) => void documents.delete(key),
    upload: (base64: string) => {
      const id = randomUUID().replaceAll("-", "");
      assets.set(id, Buffer.from(base64, "base64"));
      return id;
    },
    drop: (id: string) => void assets.delete(id),
    save: (filename: string, base64: string) => void downloads.push({ filename, data: Buffer.from(base64, "base64") }),
    sample: async (request: Omit<SampleRequest, "images"> & { images: string[] }) => {
      const received = { ...request, images: request.images.map((image) => Buffer.from(image, "base64")) };
      requests.push(received);
      return answer(received);
    },
  };

  const open = async (browser: Browser, options: BrowserContextOptions, unavailable: string[] = []): Promise<Page> => {
    const page = await browser.newPage(options);
    await page.exposeFunction("callTest", (name: string, args: never[]) => handlers[name](...args));
    page.setDefaultTimeout(10_000);
    await page.addInitScript("globalThis.__name = (value) => value"); // tsx が関数に付ける印を、ページの中でも読めるようにする
    await page.addInitScript(defineClaude, unavailable);
    await page.goto(url);
    return page;
  };
  return { open, documents, assets, downloads, requests, close: () => void server.close(() => {}).closeAllConnections() };
}

/** ブラウザの中で動く。機能は claude.ai の型の説明に合わせ、凍結した値や { code } のエラーもまねる */
function defineClaude(unavailable: string[]) {
  const call = (name: string, ...args: unknown[]) => (window as unknown as { callTest(name: string, args: unknown[]): Promise<unknown> }).callTest(name, args);
  const toBase64 = (blob: Blob) =>
    new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.readAsDataURL(blob);
    });
  const snapshot = (id: string, data: unknown) => ({ id, exists: data !== null, data: () => (data === null ? undefined : Object.freeze(data)) });
  const doc = (key: string) => ({
    get: async () => snapshot(key.split("/").at(-1)!, await call("get", key)),
    set: (data: unknown) => call("set", key, data),
    delete: () => call("remove", key),
  });
  const json = async (prompt: string, options: { images: Blob[]; signal: AbortSignal; modelTier: string; cache: boolean }) => {
    const { images, signal, ...rest } = options;
    const aborted = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject({ code: "cancelled", message: "aborted" })));
    const reply = (await Promise.race([aborted, call("sample", { prompt, images: await Promise.all(images.map(toBase64)), ...rest })])) as { value: unknown } | { error: string; reason?: string };
    if ("error" in reply) throw { code: reply.error, message: "テスト用のエラー", reason: reply.reason };
    return reply.value;
  };
  const capabilities: Record<string, unknown> = {
    sample: { json, limits: async () => ({ maxPromptBytes: 262144, images: { maxCount: 4 } }) },
    db: { doc, collection: (name: string) => ({ get: async () => ({ docs: ((await call("list", name)) as { id: string; data: unknown }[]).map(({ id, data }) => snapshot(id, data)) }) }) },
    assets: { upload: async (blob: Blob) => ({ id: await call("upload", await toBase64(blob)) }), delete: (id: string) => call("drop", id) },
    downloads: { save: async ({ filename, data }: { filename: string; data: Blob }) => call("save", filename, await toBase64(data)) },
  };
  Object.assign(window, { claude: { use: async (name: string) => (unavailable.includes(name) ? null : (capabilities[name] ?? null)) } });
}
