// PDFに埋め込まれた文字のうち、囲んだ範囲に入っているものを取り出す（題名や選択肢を打ち込まずに済むように）。
import { containsPoint, type Rect } from "./rect";

/** 1行分の文字と、それが占める範囲（用紙全体を 1 とした割合） */
export interface PageText {
  text: string;
  rect: Rect;
}

export function textInRect(texts: PageText[], area: Rect): string {
  const pieces = texts.flatMap(({ text, rect }) => {
    // PDFの文字は行の単位でまとまっているので、1文字ずつの位置を等幅とみなして見積もる
    const characters = [...text];
    const width = rect.width / characters.length;
    const middle = rect.y + rect.height / 2;
    const inside = characters.map((_, index) => containsPoint(area, { x: rect.x + width * (index + 0.5), y: middle }));
    const first = inside.indexOf(true);
    if (first < 0) return [];
    const last = inside.lastIndexOf(true);
    return [{ text: characters.slice(first, last + 1).join(""), left: rect.x + width * first, right: rect.x + width * (last + 1), middle, height: rect.height }];
  });

  const lines: (typeof pieces)[] = [];
  for (const piece of pieces.sort((a, b) => a.middle - b.middle)) {
    const line = lines.at(-1);
    if (line && piece.middle - line[0].middle < piece.height * 0.6) line.push(piece);
    else lines.push([piece]);
  }
  return lines
    .map((line) =>
      line
        .sort((a, b) => a.left - b.left)
        .map((piece, index) => (index > 0 && piece.left - line[index - 1].right > piece.height * 0.15 ? ` ${piece.text}` : piece.text))
        .join("")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}
