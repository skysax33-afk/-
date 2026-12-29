// src/components/register/pdfjs-files.ts の代わり。
// claude.ai では、PDFを開く裏方の処理（Web Worker）から .bcmap などを読めない。JSONにまとめておき、ページ側で読んで渡す。
import type { DocumentInitParameters } from "pdfjs-dist/types/src/display/api";

const pageUrl = (file: string) => new URL(file, document.baseURI).href;

export const pdfWorkerUrl = () => pageUrl("pdfjs/pdf.worker.min.mjs");

const BUNDLES = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" };
const loaded = new Map<string, Promise<Record<string, string>>>();

function loadBundle(name: string) {
  const loading = loaded.get(name) ?? fetch(pageUrl(`pdfjs/${name}.json`)).then((response) => response.json());
  loaded.set(name, loading);
  loading.catch(() => loaded.delete(name)); // 通信の失敗なら、次に開くときに読み直す
  return loading;
}

class BundledFiles {
  async fetch({ kind, filename }: { kind: keyof typeof BUNDLES; filename: string }): Promise<Uint8Array> {
    const base64 = (await loadBundle(BUNDLES[kind]))[filename];
    if (base64 === undefined) throw new Error(`${filename} がありません`);
    return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  }
}

export const pdfAssets = (): DocumentInitParameters => ({ useWorkerFetch: false, BinaryDataFactory: BundledFiles });
