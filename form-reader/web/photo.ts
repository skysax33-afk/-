// src/reader/photo.ts の代わり。サーバーの sharp ではなく、ブラウザの機能で写真を整える。
import { ReadError } from "../src/reader/errors";
import type { PreparedPhoto } from "../src/reader/photo";
import { assertPhotoUsable, PHOTO_UNREADABLE_MESSAGE } from "../src/reader/photo-format";
import { toJpeg, whiteCanvas } from "./image";

const MAX_EDGE = 2576;

export async function preparePhoto(bytes: Uint8Array): Promise<PreparedPhoto> {
  assertPhotoUsable(bytes);
  try {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)])); // 撮影時の回転情報は、ここで画素に反映される
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const [width, height] = [Math.round(bitmap.width * scale), Math.round(bitmap.height * scale)];
    const { canvas, context } = whiteCanvas(width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return { mediaType: "image/jpeg", base64: await toBase64(await toJpeg(canvas, 0.9)), width, height };
  } catch {
    throw new ReadError("PHOTO_UNREADABLE", PHOTO_UNREADABLE_MESSAGE);
  }
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
