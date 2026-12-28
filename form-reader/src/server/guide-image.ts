// 未記入の見本に、記入欄の番号付きの枠を描く。AIが、写真のどこがどの項目かを照らし合わせるために使う。
import sharp from "sharp";
import type { FormLayout } from "../registration/layout";
import type { Rect } from "../registration/rect";

export async function drawGuide(image: Uint8Array, layout: FormLayout): Promise<Buffer> {
  const { width, height } = await sharp(image).metadata();
  const unit = Math.max(width, height) / 100;
  /** printed は、枠の中に選択肢が印刷されているか。隠さないように番号札を枠の外（上）に出す */
  const box = (rect: Rect, number: number, { dashed, printed }: { dashed: boolean; printed: boolean }) => {
    const [x, y, w, h] = [rect.x * width, rect.y * height, rect.width * width, rect.height * height];
    const tag = { width: unit * (number > 99 ? 3.2 : number > 9 ? 2.4 : 1.7), height: unit * 1.8 };
    const top = printed ? Math.max(0, y - tag.height) : y;
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#d0021b" stroke-width="${unit * 0.22}"${dashed ? ` stroke-dasharray="${unit} ${unit * 0.6}"` : ""}/>
<rect x="${x}" y="${top}" width="${tag.width}" height="${tag.height}" fill="#d0021b"/>
<text x="${x + tag.width / 2}" y="${top + tag.height * 0.8}" font-family="sans-serif" font-weight="bold" font-size="${unit * 1.6}" text-anchor="middle" fill="#fff">${number}</text>`;
  };
  const boxes = layout.fields.flatMap(({ field, rect, optionsRect }, index) => [
    ...(optionsRect ? [box(optionsRect, index + 1, { dashed: true, printed: true })] : []),
    box(rect, index + 1, { dashed: false, printed: field.type === "choice" && !field.options.some((option) => option.code) }),
  ]);
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${boxes.join("\n")}</svg>`;
  return sharp(image).composite([{ input: Buffer.from(overlay) }]).jpeg({ quality: 88 }).toBuffer();
}
