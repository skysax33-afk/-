// 見本の上で囲んだ範囲の計算。座標と大きさは、用紙全体を 1 とした割合で持つ（画像の解像度や表示倍率に左右されない）。
export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** これより小さい範囲は、囲んだのではなく触れただけとみなす */
export const MIN_SIZE = 0.006;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function rectBetween(a: Point, b: Point): Rect {
  const [left, right] = [clamp(Math.min(a.x, b.x), 0, 1), clamp(Math.max(a.x, b.x), 0, 1)];
  const [top, bottom] = [clamp(Math.min(a.y, b.y), 0, 1), clamp(Math.max(a.y, b.y), 0, 1)];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** 用紙からはみ出さないように動かす */
export function moveRect(rect: Rect, dx: number, dy: number): Rect {
  return { ...rect, x: clamp(rect.x + dx, 0, 1 - rect.width), y: clamp(rect.y + dy, 0, 1 - rect.height) };
}

/** つまんだ角を to へ動かす。反対側の角は動かない */
export function resizeRect(rect: Rect, corner: Corner, to: Point): Rect {
  return rectBetween(
    { x: corner.endsWith("w") ? rect.x + rect.width : rect.x, y: corner.startsWith("n") ? rect.y + rect.height : rect.y },
    to,
  );
}

export function isLargeEnough(rect: Rect): boolean {
  return rect.width >= MIN_SIZE && rect.height >= MIN_SIZE;
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

/** 紙を読む順（上から下、同じ行は左から右）に並べる。縦に半分以上重なっていれば同じ行とみなす */
export function sortByPosition<T>(items: T[], rectOf: (item: T) => Rect): T[] {
  const rows: { top: number; bottom: number; items: T[] }[] = [];
  for (const item of [...items].sort((a, b) => rectOf(a).y - rectOf(b).y)) {
    const { y, height } = rectOf(item);
    const row = rows.at(-1);
    const overlap = row ? Math.min(row.bottom, y + height) - Math.max(row.top, y) : 0;
    if (row && overlap >= Math.min(row.bottom - row.top, height) / 2) row.items.push(item);
    else rows.push({ top: y, bottom: y + height, items: [item] });
  }
  return rows.flatMap((row) => row.items.sort((a, b) => rectOf(a).x - rectOf(b).x));
}
