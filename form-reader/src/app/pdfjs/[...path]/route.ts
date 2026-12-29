import { readFile } from "node:fs/promises";
import path from "node:path";

// PDFを表示するときに pdf.js が読むデータ（埋め込まれていない日本語フォントの対応表や、スキャン画像の展開）。
// 外部のサイトから読み込まなくて済むように、インストール済みのパッケージから返す。
const FOLDERS = ["cmaps", "iccs", "standard_fonts", "wasm"];

export async function GET(_request: Request, context: RouteContext<"/pdfjs/[...path]">) {
  const [folder, file, ...rest] = (await context.params).path;
  if (!FOLDERS.includes(folder) || !file || !/^[\w-]+(\.[\w-]+)+$/.test(file) || rest.length > 0) return new Response(null, { status: 404 });
  try {
    const content = await readFile(path.join(process.cwd(), "node_modules/pdfjs-dist", folder, file));
    const type = { ".wasm": "application/wasm", ".js": "text/javascript" }[path.extname(file)] ?? "application/octet-stream";
    return new Response(new Uint8Array(content), { headers: { "content-type": type, "cache-control": "max-age=86400" } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Response(null, { status: 404 });
    throw error;
  }
}
