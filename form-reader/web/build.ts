// claude.ai のページ（アーティファクト）として置くファイル一式を web/dist/ に作る。
//   npm run web:build
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { build, type Plugin } from "esbuild";
import { chromium } from "playwright";

const root = path.join(import.meta.dirname, "..");
const web = (...file: string[]) => path.join(root, "web", ...file);
const dist = web("dist");
const form = path.join(root, "forms/day-service-record/1.0");
const pdfjs = path.join(root, "node_modules/pdfjs-dist");

/** サーバーやNext.jsの役目を持つファイルを、ページの中で動くものに差し替える */
const REPLACED: Record<string, string> = {
  "src/reader/photo.ts": "photo.ts",
  "src/server/config.ts": "config.ts",
  "src/server/form-store.ts": "form-store.ts",
  "src/components/platform.tsx": "platform.tsx",
  "src/components/register/pdfjs-files.ts": "pdfjs-files.ts",
};

const replace: Plugin = {
  name: "replace",
  setup({ onLoad }) {
    onLoad({ filter: /\.tsx?$/ }, async ({ path: file }) => {
      const replacement = REPLACED[path.relative(root, file).replaceAll("\\", "/")];
      if (!replacement) return undefined;
      return { contents: `export * from ${JSON.stringify(web(replacement))};`, loader: "ts", resolveDir: root };
    });
  },
};

/** 日本語のPDFを開くのに使う文字の対応表だけを選ぶ（中国語・韓国語の分は除く） */
const isJapaneseCmap = (name: string) => name.endsWith(".bcmap") && !/CNS|GB|Korea|KSC|UniKS|B5/.test(name);

async function main() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(path.join(dist, "pdfjs"), { recursive: true });
  await build({
    absWorkingDir: root,
    entryPoints: ["web/main.tsx"],
    outdir: dist,
    bundle: true,
    chunkNames: "[name]",
    splitting: true, // PDFを開く部分は、使うときに読み込む
    format: "esm",
    target: ["es2022", "safari17"],
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { "next/link": web("next.tsx"), "next/navigation": web("next.tsx") },
    loader: { ".html": "text" },
    plugins: [replace],
    logLevel: "warning",
  });

  await Promise.all([
    cp(web("index.html"), path.join(dist, "index.html")),
    cp(path.join(form, "samples/sample-01.jpg"), path.join(dist, "sample.jpg")),
    cp(path.join(pdfjs, "legacy/build/pdf.worker.min.mjs"), path.join(dist, "pdfjs/pdf.worker.min.mjs")),
    bundle("cmaps", isJapaneseCmap),
    bundle("standard_fonts", (name) => /\.(pfb|ttf)$/.test(name)),
    bundle("wasm", (name) => name === "jbig2.wasm" || name === "openjpeg.wasm"),
    collectLicenses(),
    drawBlankForm(),
  ]);
  const files = await readdir(dist, { recursive: true });
  console.log(`web/dist に ${files.length} 件を作りました`);
}

/** ファイル名と中身（base64）の組を、1つのJSONにまとめる */
async function bundle(folder: string, isUsed: (name: string) => boolean) {
  const names = (await readdir(path.join(pdfjs, folder))).filter(isUsed);
  const entries = await Promise.all(names.map(async (name) => [name, await readFile(path.join(pdfjs, folder, name), "base64")]));
  await writeFile(path.join(dist, "pdfjs", `${folder}.json`), JSON.stringify(Object.fromEntries(entries)));
}

/** 一緒に配るPDF.jsの部品の利用条件を、1つの文書にまとめる */
async function collectLicenses() {
  const files = (await readdir(pdfjs, { recursive: true })).filter((file) => path.basename(file).startsWith("LICENSE")).sort();
  const texts = await Promise.all(files.map(async (file) => `==== pdfjs-dist/${file.replaceAll("\\", "/")} ====\n\n${await readFile(path.join(pdfjs, file), "utf8")}`));
  await writeFile(path.join(dist, "pdfjs-licenses.txt"), texts.join("\n\n"));
}

/** 最初から入っている帳票の、印刷用の画像（A4・約200dpi） */
async function drawBlankForm() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
  await page.setContent(await readFile(path.join(form, "form.html"), "utf8"));
  await page.emulateMedia({ media: "print" });
  await page.screenshot({ path: path.join(dist, "blank.jpg"), type: "jpeg", quality: 90 });
  await browser.close();
}

await main();
