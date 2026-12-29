export type ReadErrorCode =
  | "PHOTO_MISSING"
  | "PHOTO_TOO_LARGE"
  | "PHOTO_UNSUPPORTED"
  | "PHOTO_UNREADABLE"
  | "REQUEST_INVALID"
  | "THIS_COMPUTER_ONLY"
  | "TEMPLATE_NOT_FOUND"
  | "TEMPLATE_INVALID"
  | "FORM_INVALID"
  | "FORM_CONFLICT"
  | "CONFIG_INVALID"
  | "AI_REJECTED"
  | "AI_BUSY"
  | "AI_UNAVAILABLE"
  | "AI_REFUSED"
  | "AI_RESPONSE_INVALID"
  | "CANCELLED"
  | "INTERNAL";

/** 画面にそのまま表示できる日本語メッセージを持つエラー。写真や読み取り値は入れない。 */
export class ReadError extends Error {
  readonly code: ReadErrorCode;
  /** 開発者向けの補足（接続先が返したエラー文など） */
  readonly detail?: string;

  constructor(code: ReadErrorCode, message: string, detail?: string) {
    super(message);
    this.name = "ReadError";
    this.code = code;
    this.detail = detail;
  }
}
