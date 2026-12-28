const A4_RATIO = 210 / 297;
/** 用紙の外側に少し余白が写るよう、映像いっぱいではなくこの割合に収める */
const FILL = 0.92;

/** 映像の縦横比（幅÷高さ）に収まる A4縦のガイド枠の大きさを、映像に対する割合（%）で返す。 */
export function guideSize(videoRatio: number): { width: number; height: number } {
  const relative = A4_RATIO / videoRatio;
  return relative <= 1
    ? { width: relative * FILL * 100, height: FILL * 100 }
    : { width: FILL * 100, height: (FILL * 100) / relative };
}
