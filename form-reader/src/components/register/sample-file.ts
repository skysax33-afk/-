// 登録に使う見本（PDF・写真）を開いて、囲むための画像にする。PDFはブラウザの中だけで処理し、そのままの形では送らない。
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PHOTO_UNSUPPORTED_MESSAGE } from "@/reader/photo-format";
import type { PageText } from "@/registration/page-text";
import { canvasToJpeg, findPhotoProblem } from "../photo-file";

/** 画像の長辺（px）。読み取りに使う写真の上限と同じ */
const IMAGE_EDGE = 2576;
const MAX_PDF_BYTES = 50 * 1024 * 1024;

export interface SamplePage {
  image: Blob;
  /** PDFに埋め込まれている文字。写真やスキャンしただけのPDFにはない */
  texts: PageText[];
}

export interface SampleFile {
  pageCount: number;
  openPage: (pageNumber: number) => Promise<SamplePage>;
}

/** 画面にそのまま表示できるメッセージを持つエラー */
export class SampleFileError extends Error {}

export async function openSampleFile(file: Blob): Promise<SampleFile> {
  const head = new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer());
  if (head.includes("%PDF-")) return openPdf(file);
  const problem = await findPhotoProblem(file);
  if (problem) throw new SampleFileError(problem === PHOTO_UNSUPPORTED_MESSAGE ? "開けない形式です。PDF・JPEG・PNG のどれかを選んでください。" : problem);
  return { pageCount: 1, openPage: async () => ({ image: file, texts: [] }) };
}

async function openPdf(file: Blob): Promise<SampleFile> {
  if (file.size > MAX_PDF_BYTES) throw new SampleFileError("PDFの容量が大きすぎます（上限 50MB）。必要なページだけのPDFにしてください。");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
  const assets = (folder: string) => new URL(`/pdfjs/${folder}/`, window.location.href).href;
  let document: PDFDocumentProxy;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: assets("cmaps"),
      iccUrl: assets("iccs"),
      standardFontDataUrl: assets("standard_fonts"),
      wasmUrl: assets("wasm"),
    }).promise;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") {
      throw new SampleFileError("パスワード付きのPDFは開けません。パスワードを外したPDFか、印刷したものの写真を選んでください。");
    }
    throw new SampleFileError("PDFを開けませんでした。ファイルが壊れていないか確認するか、印刷したものの写真を選んでください。");
  }

  return {
    pageCount: document.numPages,
    async openPage(pageNumber) {
      const page = await document.getPage(pageNumber);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: IMAGE_EDGE / Math.max(original.width, original.height) });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;

      const { items } = await page.getTextContent();
      const texts = items.flatMap((item): PageText[] => {
        if (!("str" in item) || item.str.trim() === "") return [];
        // 文字の置かれた位置（左下）と大きさを、画像の上の割合に直す
        const [a, b, c, d, left, baseline] = pdfjs.Util.transform(viewport.transform, item.transform);
        if (Math.abs(b) > Math.abs(a)) return []; // 縦向きに回転した文字は範囲を見積もれない
        const height = Math.hypot(c, d);
        return [
          {
            text: item.str,
            rect: {
              x: left / viewport.width,
              y: (baseline - height * 0.85) / viewport.height,
              width: (item.width * viewport.scale) / viewport.width,
              height: height / viewport.height,
            },
          },
        ];
      });
      return { image: await canvasToJpeg(canvas), texts };
    },
  };
}
