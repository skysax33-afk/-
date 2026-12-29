// 未記入の見本に、記入欄の番号付きの枠を描く。
import sharp from "sharp";
import { guideSvg } from "../registration/guide-svg";
import type { FormLayout } from "../registration/layout";

export async function drawGuide(image: Uint8Array, layout: FormLayout): Promise<Buffer> {
  const { width, height } = await sharp(image).metadata();
  return sharp(image)
    .composite([{ input: Buffer.from(guideSvg(layout, { width, height })) }])
    .jpeg({ quality: 88 })
    .toBuffer();
}
