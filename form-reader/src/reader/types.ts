// 画面とサーバーの両方で使う型。
import type { FieldValue } from "./field-value";

/** read=読み取れた / blank=空欄 / needs_review=要確認 */
export type ReadingStatus = "read" | "blank" | "needs_review";

export interface FieldReading {
  id: string;
  status: ReadingStatus;
  /** 写真から読めた文字。空欄や、何も読めなかったときは null */
  rawText: string | null;
  /** 項目定義に沿って整えた値。read 以外は必ず null（数値の 0 は有効な値） */
  value: FieldValue | null;
  /** 要確認の理由。それ以外は null */
  reason: string | null;
}

export interface ReaderInfo {
  /** claude-ai は、claude.ai のページ（web/）で、開いている人の Claude に読み取らせるとき */
  mode: "mock" | "anthropic" | "claude-code" | "claude-ai";
  modelId: string | null;
  /** 見本（未記入HTMLと、あれば見本画像）をAIに渡したか。比較用の設定で false にできる */
  templateHtml: boolean;
}

/** AIの呼び出しで使った量 */
export interface AiUsage {
  /** 写真・見本・説明文など、AIに渡した分 */
  inputTokens: number;
  /** AIが書いた分（考えるのに使った分を含む） */
  outputTokens: number;
  /** ログイン中のアカウントの、プランの使用枠。Claude Code で動かし、枠の情報が返ってきたときだけ入る */
  plan?: PlanWindow[];
}

export interface PlanWindow {
  name: "five_hour" | "seven_day";
  /** 使った割合。1 で上限 */
  used: number;
  /** 使った分が戻る時刻（ISO 8601） */
  resetsAt: string;
}

export interface ReadResult {
  formId: string;
  version: string;
  reader: ReaderInfo;
  /** 項目定義と同じ順・同じ件数 */
  fields: FieldReading[];
  /** 項目には表れない返却の問題（定義にない項目IDなど） */
  warnings: string[];
  /** この読み取りの使用量。AIを呼ばないモックでは null */
  usage: AiUsage | null;
}
