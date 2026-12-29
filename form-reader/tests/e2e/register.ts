// 見本を囲って帳票を登録し、写真から見分けて読み取るまでの通しテスト。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Browser, Page } from "playwright";
import { answerIdentify, type FakeReply, loadSample } from "../helpers";
import { assertNoSidewaysScroll, badge, click, DESKTOP, heading, PHONE, pick, row, screenshot } from "./page";

/** 用紙の上の範囲（mm）。左・上・右・下 */
type Area = [number, number, number, number];

export const textbox = (page: Page, name: string) => page.getByRole("textbox", { name });
const select = (page: Page, name: string, option: string) => page.getByRole("combobox", { name }).selectOption(option);

/** 見本の上の位置（mm）を、画面の座標にする */
async function pointOnStage(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await page.getByTestId("stage").boundingBox())!;
  return [box.x + (box.width * x) / 210, box.y + (box.height * y) / 297];
}

export async function drag(page: Page, [left, top, right, bottom]: Area) {
  await page.mouse.move(...(await pointOnStage(page, left, top)));
  await page.mouse.down();
  await page.mouse.move(...(await pointOnStage(page, (left + right) / 2, (top + bottom) / 2)));
  await page.mouse.move(...(await pointOnStage(page, right, bottom)));
  await page.mouse.up();
}

export async function drawField(page: Page, area: Area, label: string, type?: string) {
  await drag(page, area);
  await textbox(page, "項目の名前").fill(label);
  if (type) await select(page, "書かれる内容", type);
}

export async function openForm(browser: Browser) {
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  await page.setContent(await readFile("tests/e2e/visit-form.html", "utf8"));
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const photo = await page.locator("#form").screenshot({ type: "jpeg" });
  await page.close();
  return { pdf, photo };
}

export async function registerFlow(
  browser: Browser,
  url: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  requests: { body: any }[],
  setReply: (reply: (body: unknown) => FakeReply) => void,
) {
  const { pdf, photo } = await openForm(browser);
  const page = await browser.newPage(DESKTOP);
  const alert = page.locator("main [role=alert]").first();
  const choose = (name: string, mimeType: string, buffer: Buffer) => page.getByTestId("sample-input").setInputFiles({ name, mimeType, buffer });
  await page.goto(url);
  await page.getByRole("link", { name: "PDF・写真から帳票を登録する" }).click();
  await heading(page, "未記入の見本を選んでください");

  await choose("memo.txt", "text/plain", Buffer.from("見本ではありません"));
  await alert.filter({ hasText: "PDF・JPEG・PNG" }).waitFor();
  await choose("broken.pdf", "application/pdf", Buffer.from("%PDF-1.7\nこわれている"));
  await alert.filter({ hasText: "PDFを開けませんでした" }).waitFor();

  // 2ページ目の帳票を開き、何も囲まずに登録しようとすると、足りないものを案内する
  await choose("visit.pdf", "application/pdf", pdf);
  await page.getByRole("combobox", { name: "ページ" }).selectOption("2");
  await click(page, "この帳票を登録する");
  await page.getByText("見分ける条件を1つ以上囲んでください").waitFor();
  await page.getByText("記入欄を1つ以上囲んでください").waitFor();

  // 囲むと、PDFの文字が入る
  await drag(page, [15, 22, 120, 37]);
  assert.equal(await textbox(page, "印刷されている文字").inputValue(), "訪問時 健康観察票");
  assert.equal(await textbox(page, "帳票の名前").inputValue(), "訪問時 健康観察票");
  await drag(page, [155, 12, 195, 21]);
  assert.equal(await textbox(page, "印刷されている文字").inputValue(), "様式第7号");

  // 表の行を、境目からすぐに続けて囲める
  await click(page, "記入欄");
  await drawField(page, [60, 45, 190, 60], "氏名");
  await drawField(page, [60, 60, 190, 75], "訪問日", "date");
  await drawField(page, [60, 75, 190, 90], "体温", "number");
  await textbox(page, "単位").fill("℃");
  await select(page, "小数", "1");
  await textbox(page, "下限").fill("30");
  await textbox(page, "上限").fill("45");
  await drawField(page, [60, 90, 190, 105], "服薬", "check");
  await drawField(page, [160, 113, 190, 133], "本日の状態", "code");
  await click(page, "選択肢の一覧も囲む");
  await drag(page, [18, 112, 80, 140]);
  assert.equal(await textbox(page, "選択肢").inputValue(), "a. 変わりなし\nb. 食欲がない\nc. 痛みがある");

  // 足りない項目があれば、その枠を開いて伝える
  await click(page, "この帳票を登録する");
  await page.locator(".region-item .field-error").filter({ hasText: "選択肢を2つ以上" }).waitFor();
  await textbox(page, "選択肢").fill("済\n未");
  assert.equal(await page.locator(".region-item .field-error").count(), 0);
  await assertNoSidewaysScroll(page);
  await screenshot(page, "9-register");
  await click(page, "この帳票を登録する");
  await heading(page, "「訪問時 健康観察票」を登録しました");
  await page.getByRole("link", { name: "最初の画面で読み取る" }).click();

  const entry = page.locator(".form-list li").filter({ hasText: "訪問時 健康観察票" });
  await entry.waitFor();
  assert.match(await entry.innerText(), /「様式第7号」「訪問時 健康観察票」[\s\S]*記入欄 5件　版 1\.0/);
  await screenshot(page, "10-forms", true);

  // 写真に印刷された文字から帳票を見分けて、その帳票として読み取る
  let printed = ["様式第7号", "訪問時 健康観察票"];
  const fieldsOf = (values: [string, string, string][]) =>
    JSON.stringify({ fields: values.map(([field_id, raw_text, value]) => ({ field_id, status: raw_text ? "read" : "blank", raw_text, value, reason: "" })) });
  setReply(
    (body) =>
      answerIdentify(body, printed) ?? {
        text: fieldsOf([["field_1", "見本 太郎", "見本 太郎"], ["field_2", "2026年12月1日", "2026-12-01"], ["field_3", "36.5", "36.5"], ["field_4", "未", "未"], ["field_5", "b", "食欲がない"]]),
      },
  );
  await pick(page, "visit.jpg", "image/jpeg", photo);
  await click(page, "この写真を読み取る");
  await heading(page, "読み取り結果の確認");
  assert.match(await page.locator(".form-name").innerText(), /訪問時 健康観察票　版 1\.0/);
  assert.equal(await badge(page, "field_5"), "読み取れた");
  assert.match(await row(page, "field_5").locator(".ai-reading").innerText(), /「b」 → b\. 食欲がない/);
  assert.equal(requests.length, 2, "見分けと読み取りの2回だけ");
  const images = requests[1].body.messages[0].content.filter((block: { type: string }) => block.type === "image");
  assert.equal(images.length, 2, "写真と、番号付きの枠を描いた見本");
  await click(page, "確定する");
  const record = JSON.parse(await page.getByTestId("record-json").innerText());
  assert.deepEqual(record.values, { field_1: "見本 太郎", field_2: "2026-12-01", field_3: 36.5, field_4: "未", field_5: "食欲がない" });

  // 見分けが違っていたら選び直せる。条件が合わないときも、合っている条件を見て選べる
  await click(page, "違う帳票として読み直す");
  await page.getByText("読み直す帳票を選んでください").waitFor();
  await click(page, "撮り直す・選び直す");
  printed = ["訪問時 健康観察票"];
  await pick(page, "visit.jpg", "image/jpeg", photo);
  await click(page, "この写真を読み取る");
  await page.getByText("条件がすべて合う帳票がありませんでした").waitFor();
  const candidates = page.locator(".candidates button");
  assert.match(await candidates.first().innerText(), /訪問時 健康観察票[\s\S]*写真にある: 「訪問時 健康観察票」[\s\S]*見つからない: 「様式第7号」/);
  await screenshot(page, "11-choose");
  await candidates.first().click();
  await heading(page, "読み取り結果の確認");
  await click(page, "別の写真を読み取る");

  // 直すと新しい版になる。押して選んだ枠は、動かしても大きさを変えてもほかの枠を作らない
  await entry.getByRole("link", { name: "直す" }).click();
  await heading(page, "見分ける条件");
  const region = page.locator(".region").filter({ hasText: /^5$/ });
  await page.mouse.click(...(await pointOnStage(page, 175, 123)));
  await region.locator("i").first().waitFor();
  const before = (await region.boundingBox())!;
  await drag(page, [175, 123, 175, 143]);
  await drag(page, [190, 153, 200, 163]);
  const after = (await region.boundingBox())!;
  assert.ok(after.y > before.y + 10 && after.width > before.width + 5 && after.height > before.height + 5);
  await page.getByTestId("stage").press("ArrowRight");
  assert.equal(await page.locator(".region").count(), 8, "枠の数は変わらない");
  await textbox(page, "項目の名前").fill("今日の状態");
  await click(page, "直した内容を保存する");
  await heading(page, "を登録しました");
  await page.getByRole("link", { name: "最初の画面で読み取る" }).click();
  await entry.filter({ hasText: "版 1.1" }).waitFor();

  // 確認で取り消せば残り、進めれば消える
  page.once("dialog", (dialog) => dialog.dismiss());
  await entry.getByRole("button", { name: "削除" }).click();
  assert.equal(await entry.count(), 1);
  page.once("dialog", (dialog) => dialog.accept());
  await entry.getByRole("button", { name: "削除" }).click();
  await entry.waitFor({ state: "detached" });
  await page.close();
}

/** スマホの指の操作で、写真から登録する。モックでは写真を見分けられないので、帳票を選んで読み取る */
export async function registerOnPhoneFlow(browser: Browser, url: string) {
  const { photo } = await openForm(browser);
  const page = await browser.newPage(PHONE);
  await page.goto(`${url}/register`);
  await page.getByTestId("sample-input").setInputFiles({ name: "visit.jpg", mimeType: "image/jpeg", buffer: photo });
  const stage = page.getByTestId("stage");
  await stage.waitFor();
  await assertNoSidewaysScroll(page);

  const touch = await page.context().newCDPSession(page);
  const swipe = async ([left, top, right, bottom]: Area) => {
    await stage.scrollIntoViewIfNeeded();
    const points = [await pointOnStage(page, left, top), await pointOnStage(page, (left + right) / 2, (top + bottom) / 2), await pointOnStage(page, right, bottom)];
    for (const [index, [x, y]] of points.entries()) {
      await touch.send("Input.dispatchTouchEvent", { type: index === 0 ? "touchStart" : "touchMove", touchPoints: [{ x, y }] });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await swipe([15, 22, 120, 37]);
  assert.equal(await textbox(page, "印刷されている文字").inputValue(), "", "写真からは文字を取り出せないので、手で入力する");
  await textbox(page, "印刷されている文字").fill("訪問時 健康観察票");
  await textbox(page, "帳票の名前").fill("健康観察票");
  await click(page, "記入欄");
  await swipe([60, 45, 190, 60]);
  await textbox(page, "項目の名前").fill("氏名");
  await stage.scrollIntoViewIfNeeded();
  await screenshot(page, "12-register-phone");

  // 拡大したときは、囲む操作と動かす操作を切り替えられる
  await click(page, "拡大");
  await click(page, "見本を動かす");
  await swipe([60, 60, 120, 75]);
  assert.equal(await page.locator(".region").count(), 2);
  await click(page, "この帳票を登録する");
  await heading(page, "「健康観察票」を登録しました");
  await page.getByRole("link", { name: "最初の画面で読み取る" }).click();

  await heading(page, "読み取れる帳票");
  await pick(page, "sample.jpg", "image/jpeg", await loadSample());
  await click(page, "この写真を読み取る");
  await page.getByText("モックは写真を見ないため").waitFor();
  await page.getByRole("button", { name: "健康観察票", exact: true }).click();
  await heading(page, "読み取り結果の確認");
  assert.equal(await badge(page, "field_1"), "要確認");
  await assertNoSidewaysScroll(page);
  await page.close();
}
