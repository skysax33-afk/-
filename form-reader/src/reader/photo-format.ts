// 写真の形式と容量の決まり。画面とサーバーの両方で使う。
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
export const PHOTO_TOO_LARGE_MESSAGE = `写真の容量が大きすぎます（上限 ${MAX_PHOTO_BYTES / 1024 / 1024}MB）。カメラの画質を下げて撮り直すか、別の画像を選んでください。`;
export const PHOTO_UNSUPPORTED_MESSAGE =
  "読み取れない形式の画像です。JPEG か PNG の画像を選んでください（HEIC や PDF には対応していません）。";
export const PHOTO_UNREADABLE_MESSAGE =
  "画像を開けませんでした。ファイルが壊れている可能性があります。撮り直すか、別の画像を選んでください。";

/** 拡張子や申告された形式ではなく、ファイルの先頭のバイト列で判定する。 */
export function detectPhotoType(bytes: Uint8Array): "image/jpeg" | "image/png" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((byte, index) => bytes[index] === byte)) return "image/png";
  return null;
}
