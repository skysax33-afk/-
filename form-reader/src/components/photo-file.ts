// ブラウザ側での写真の確認と回転。
import {
  detectPhotoType,
  MAX_PHOTO_BYTES,
  PHOTO_TOO_LARGE_MESSAGE,
  PHOTO_UNREADABLE_MESSAGE,
  PHOTO_UNSUPPORTED_MESSAGE,
} from "@/reader/photo-format";

/** 使えない画像なら理由を、使えるなら null を返す。送信前に気付けるようにするための確認で、サーバーでも検査する。 */
export async function findPhotoProblem(photo: Blob): Promise<string | null> {
  if (photo.size > MAX_PHOTO_BYTES) return PHOTO_TOO_LARGE_MESSAGE;
  const head = new Uint8Array(await photo.slice(0, 16).arrayBuffer());
  if (!detectPhotoType(head)) return PHOTO_UNSUPPORTED_MESSAGE;
  try {
    (await createImageBitmap(photo)).close();
    return null;
  } catch {
    return PHOTO_UNREADABLE_MESSAGE;
  }
}

/** iPhone の canvas の上限（約1670万画素）を超えない長辺 */
const MAX_CANVAS_EDGE = 3000;

/** 時計回りに90度回した写真を作る。EXIFの回転は画素に反映済みになる。 */
export async function rotatePhoto(photo: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  const scale = Math.min(1, MAX_CANVAS_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = height;
  canvas.height = width;
  const context = canvas.getContext("2d")!;
  context.translate(height, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvasToJpeg(canvas);
}

export function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("画像を作成できませんでした"))), "image/jpeg", 0.92);
  });
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function fileTimestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
