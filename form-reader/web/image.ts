// ブラウザでの画像の加工。
import type { PreparedPhoto } from "../src/reader/photo";

export function toBlob({ base64, mediaType }: PreparedPhoto): Blob {
  return new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))], { type: mediaType });
}

export function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("画像を作成できませんでした"))), "image/jpeg", quality);
  });
}

/** 白い紙の上に描く。透けている画像の背景が黒くならないようにするため */
export function whiteCanvas(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  return { canvas, context };
}

/** Claude に渡すときに、1枚がこの画素数まで縮められる */
const STRIP_PIXELS = 1_200_000;
/** 切れ目にかかった文字がどちらかには全部入るように重ねる分（写真の高さに対する割合） */
const OVERLAP = 0.03;

/** 見出しと記入欄が並んで写るように、横長の帯に切り分ける。縮めなくてよい大きさなら切り分けない */
export async function cutIntoStrips(photo: Blob, maxCount: number): Promise<Blob[]> {
  const bitmap = await createImageBitmap(photo);
  const { width, height } = bitmap;
  const count = Math.min(maxCount, 4, Math.ceil((width * height) / STRIP_PIXELS));
  const strips: Blob[] = [];
  for (let index = 0; count > 1 && index < count; index++) {
    const top = Math.round(height * Math.max(0, index / count - OVERLAP));
    const bottom = Math.round(height * Math.min(1, (index + 1) / count + OVERLAP));
    const { canvas, context } = whiteCanvas(width, bottom - top);
    context.drawImage(bitmap, 0, -top);
    strips.push(await toJpeg(canvas, 0.9));
  }
  bitmap.close();
  return strips;
}
