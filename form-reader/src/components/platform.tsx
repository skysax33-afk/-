// 動かす場所によって変わる機能。claude.ai のページとして動かすときは、web/platform.tsx に差し替える。
import type { RegisteredForm } from "@/server/form-store";

/** 写真の撮り方。app: このアプリの撮影画面 / device: 端末のカメラアプリ / none: 撮影しない */
export const camera: "app" | "device" | "none" = "app";

/** 読み取りや登録の受付（src/app/api）を呼び出す */
export function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, init);
}

export async function askConfirm(question: string): Promise<boolean> {
  return window.confirm(question);
}

/** ファイルを端末に保存する。保存できなければ失敗する */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function BlankFormLink({ form }: { form: RegisteredForm }) {
  const { formId, version } = form.definition;
  return <a href={`/forms/${formId}/${version}${form.editable ? "/blank" : ""}`} target="_blank" rel="noreferrer">未記入の帳票を開く</a>;
}
