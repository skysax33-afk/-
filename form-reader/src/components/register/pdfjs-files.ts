// pdf.js が使うファイルの場所。claude.ai のページとして動かすときは、web/pdfjs-files.ts に差し替える。
import type { DocumentInitParameters } from "pdfjs-dist/types/src/display/api";

export const pdfWorkerUrl = () => new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;

/** 日本語の文字の対応表や、画像を開く部品の渡し方 */
export function pdfAssets(): DocumentInitParameters {
  const url = (folder: string) => new URL(`/pdfjs/${folder}/`, window.location.href).href;
  return { cMapUrl: url("cmaps"), iccUrl: url("iccs"), standardFontDataUrl: url("standard_fonts"), wasmUrl: url("wasm") };
}
