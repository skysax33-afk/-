// src/components/platform.tsx の代わり。サーバーの受付（src/app/api）を、ページの中でそのまま動かす。
import { PUT as saveForm } from "../src/app/api/forms/route";
import { DELETE as deleteForm } from "../src/app/api/forms/[formId]/route";
import { POST as identify } from "../src/app/api/identify/route";
import { POST as read } from "../src/app/api/read/route";
import { GET as sample } from "../src/app/forms/[formId]/[version]/sample/route";
import type { RegisteredForm } from "../src/server/form-store";
import { capability, errorCode } from "./claude";
import { loadBlankImage } from "./form-store";

/** ページの中の撮影画面は使えないので、スマホではカメラアプリを開く。PCでは画像を選ぶ */
export const camera: "app" | "device" | "none" = window.matchMedia("(pointer: coarse)").matches ? "device" : "none";

export async function request(path: string, init?: RequestInit): Promise<Response> {
  const incoming = new Request(new URL(path, window.location.origin), init);
  const [first, second, ...rest] = path.split("/").filter(Boolean);
  if (first === "forms") return sample(incoming, { params: Promise.resolve({ formId: second, version: rest[0] }) });
  if (second === "identify") return identify(incoming);
  if (second === "read") return read(incoming);
  return rest.length > 0 ? deleteForm(incoming, { params: Promise.resolve({ formId: rest[0] }) }) : saveForm(incoming);
}

/** window.confirm はこのページでは使えないので、同じ役目の小さな画面を出す */
export function askConfirm(question: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "confirm";
    const text = document.createElement("p");
    text.textContent = question;
    const form = document.createElement("form");
    form.method = "dialog";
    form.className = "button-row";
    for (const [value, label] of [["yes", "はい"], ["no", "やめる"]]) {
      const button = document.createElement("button");
      button.value = value;
      button.textContent = label;
      button.className = value === "yes" ? "button primary" : "button";
      form.append(button);
    }
    dialog.append(text, form);
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  const downloads = await capability("downloads");
  if (!downloads) throw new Error("この画面ではファイルを保存できません");
  await downloads.save({ filename: fileName, data: blob }).catch((error) => {
    if (errorCode(error) !== "declined") throw error; // 保存しないことを選んだときは、失敗ではない
  });
}

export function BlankFormLink({ form }: { form: RegisteredForm }) {
  const { formId, title } = form.definition;
  const save = async (button: HTMLButtonElement) => {
    try {
      await saveFile(await loadBlankImage(formId), `${title}（未記入）.jpg`);
    } catch {
      button.textContent = "未記入の帳票を保存できませんでした";
    }
  };
  return <button type="button" className="link" onClick={(event) => save(event.currentTarget)}>未記入の帳票を保存（印刷用）</button>;
}
