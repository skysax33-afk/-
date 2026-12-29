// AIに渡す前に写真を整える。撮影時の回転情報（EXIF）を画素に反映し、位置情報などのメタデータは落とす。
import sharp from "sharp";
import { ReadError } from "./errors";
import { assertPhotoUsable, PHOTO_UNREADABLE_MESSAGE } from "./photo-format";

/** 長辺の上限（px）。これより大きい画像は接続先の側でも縮小される。 */
const MAX_EDGE = 2576;

export interface PreparedPhoto {
  mediaType: "image/jpeg";
  base64: string;
  width: number;
  height: number;
}

export async function preparePhoto(bytes: Uint8Array): Promise<PreparedPhoto> {
  assertPhotoUsable(bytes);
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
