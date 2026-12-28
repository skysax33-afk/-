// AIに渡す前に写真を整える。撮影時の回転情報（EXIF）を画素に反映し、位置情報などのメタデータは落とす。
import sharp from "sharp";
import { ReadError } from "./errors";
import {
  detectPhotoType,
  MAX_PHOTO_BYTES,
  PHOTO_TOO_LARGE_MESSAGE,
  PHOTO_UNREADABLE_MESSAGE,
  PHOTO_UNSUPPORTED_MESSAGE,
} from "./photo-format";

/** 長辺の上限（px）。これより大きい画像は接続先の側でも縮小される。 */
const MAX_EDGE = 2576;

export interface PreparedPhoto {
  mediaType: "image/jpeg";
  base64: string;
  width: number;
  height: number;
}

export async function preparePhoto(bytes: Uint8Array): Promise<PreparedPhoto> {
  if (bytes.byteLength === 0) throw new ReadError("PHOTO_MISSING", "写真が空です。撮り直すか、画像を選び直してください。");
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new ReadError("PHOTO_TOO_LARGE", PHOTO_TOO_LARGE_MESSAGE);
  if (!detectPhotoType(bytes)) throw new ReadError("PHOTO_UNSUPPORTED", PHOTO_UNSUPPORTED_MESSAGE);
  try {
    const { data, info } = await sharp(bytes, { failOn: "error" })
      .autoOrient()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    return { mediaType: "image/jpeg", base64: data.toString("base64"), width: info.width, height: info.height };
  } catch {
    throw new ReadError("PHOTO_UNREADABLE", PHOTO_UNREADABLE_MESSAGE);
  }
}
