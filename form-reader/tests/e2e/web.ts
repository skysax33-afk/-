// claude.ai のページとして動かす版（web/）の通しテスト。先に `npm run web:build` が必要。AIの返事は偽物。
// 画面の画像がほしいときは、環境変数 E2E_SCREENSHOTS に保存先のフォルダーを指定する。
import assert from "node:assert/strict";
import { type Browser, chromium } from "playwright";
import sharp from "sharp";
import { DEFAULT_FORM, loadMockResponse } from "../../src/server/form-store";
import { loadExpected } from "../helpers";
import { type SampleReply, type SampleRequest, startClaudePage } from "./claude-page";
import { assertNoSidewaysScroll, badge, click, DESKTOP, heading, PHONE, pick, row, screenshot } from "./page";
import { drag, drawField, openForm, textbox } from "./register";

/** 見分けの依頼なら、写真に printed の文字が印刷されていたとして答える */
function answerIdentify({ prompt }: SampleRequest, printed: string[]): SampleReply | null {
  const conditions = prompt.match(/<conditions>([\s\S]*)<\/conditions>/);
  if (!conditions) return null;
  const list = JSON.parse(conditions[1]) as { id: string; text: string }[];
  return { value: { conditions: list.map(({ id, text }) => ({ id, seen_text: printed.includes(text) ? text : "" })) } };
}

const sites: Awaited<ReturnType<typeof startClaudePage>>[] = [];
async function start(answer: Parameters<typeof startClaudePage>[0]) {
  const site = await startClaudePage(answer);
  sites.push(site);
  return site;
}

async function readFlow(browser: Browser) {
  let reply: SampleReply | null = null;
  const fixed = JSON.parse(await loadMockResponse(DEFAULT_FORM.formId, DEFAULT_FORM.version));
  const site = await start((request) => reply ?? answerIdentify(request, ["通所介護 利用記録"]) ?? { value: fixed });
  const page = await site.open(browser, PHONE);
  const alert = page.locator("main [role=alert]").first();
  await page.getByRole("link", { name: "PDF・写真から帳票を登録する" }).waitFor();
  assert.match(await page.getByTestId("reader-notice").innerText(), /このページを開いている人の Claude/);
  await assertNoSidewaysScroll(page);
  await screenshot(page, "web-1-start", true);

  // スマホでは、撮影のボタンが端末のカメラを開く
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click(page, "カメラで撮影する")]);
  assert.equal(await chooser.element().getAttribute("capture"), "environment");

  await click(page, "記入済みサンプルで試す");
  await heading(page, "写真を確認してください");
  for (const [code, message] of [["not_granted", "許可されていないため"], ["rate_limited", "短い間に読み取りが続いた"], ["invalid_json", "途中で終わった"], ["upstream_error", "返事を受け取れませんでした"]]) {
    reply = { error: code };
    await page.getByRole("button", { name: /読み取る$/ }).click();
    await alert.filter({ hasText: message }).waitFor();
  }
  reply = { error: "rate_limited", reason: "usage_limit" };
  await click(page, "もう一度読み取る");
  await alert.filter({ hasText: "使用量が上限" }).waitFor();

  reply = null;
  site.requests.length = 0;
  await click(page, "もう一度読み取る");
  await heading(page, "読み取り結果の確認");
  assert.equal(site.requests.length, 2, "見分けと読み取りの2回だけ");
  const { images, prompt, modelTier, cache } = site.requests[1];
  assert.deepEqual([modelTier, cache], ["complex", false]);
  assert.match(prompt, /［画像1］[\s\S]*<blank_form_html>[\s\S]*<field_definitions>[\s\S]*［画像2］〜［画像4］は、［画像1］を上から順に3つに切り分けて/);
  const sizes = await Promise.all(images.map((image) => sharp(image).metadata()));
  assert.deepEqual([sizes[0].width, sizes[0].height, sizes.length], [1800, 2399, 4]);
  assert.ok(sizes.slice(1).every(({ width, height }) => width === 1800 && height > 2399 / 3 && height < 2399 / 2));

  // 確認して直し、JSONを受け取る
  assert.equal(await badge(page, "blood_pressure_diastolic"), "要確認");
  await row(page, "blood_pressure_diastolic").getByRole("textbox").fill("78");
  await click(page, "この値で確認済みにする");
  await click(page, "別の写真を読み取る");
  await page.getByRole("dialog").getByText("確認した内容は消えます").waitFor();
  await click(page, "やめる");
  await click(page, "確定する");
  const record = JSON.parse(await page.getByTestId("record-json").innerText());
  assert.deepEqual(record.values, await loadExpected());
  await click(page, "JSONを保存");
  await assertNoSidewaysScroll(page);
  await click(page, "別の写真を読み取る");
  await click(page, "未記入の帳票を保存（印刷用）");
  for (let waited = 0; site.downloads.length < 2 && waited < 100; waited++) await page.waitForTimeout(50);
  const [json, blank] = site.downloads;
  assert.match(json.filename, /^day-service-record_1\.0_.*\.json$/);
  assert.deepEqual(JSON.parse(json.data.toString("utf8")), record);
  assert.equal(blank.filename, "通所介護 利用記録（未記入）.jpg");
  assert.equal((await sharp(blank.data).metadata()).width, 1588);
  await page.close();
}

async function registerFlow(browser: Browser) {
  let printed = ["様式第7号", "訪問時 健康観察票"];
  const reading = { fields: [["field_1", "見本 太郎", "見本 太郎"], ["field_2", "a", "変わりなし"]].map(([field_id, raw_text, value]) => ({ field_id, status: "read", raw_text, value, reason: "" })) };
  const site = await start((request) => answerIdentify(request, printed) ?? { value: reading });
  const { pdf, photo } = await openForm(browser);
  const page = await site.open(browser, DESKTOP);
  await page.getByRole("link", { name: "PDF・写真から帳票を登録する" }).click();
  await page.getByTestId("sample-input").setInputFiles({ name: "visit.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("combobox", { name: "ページ" }).selectOption("2");
  await page.waitForFunction(() => document.querySelector<HTMLSelectElement>(".page-picker select")?.disabled === false);
  await drag(page, [15, 22, 120, 37]);
  assert.equal(await textbox(page, "印刷されている文字").inputValue(), "訪問時 健康観察票", "PDFの文字が入る");
  await drag(page, [155, 12, 195, 21]);
  await click(page, "記入欄");
  await drawField(page, [60, 45, 190, 60], "氏名");
  await drawField(page, [160, 113, 190, 133], "本日の状態", "code");
  await click(page, "選択肢の一覧も囲む");
  await drag(page, [18, 112, 80, 140]);
  await screenshot(page, "web-2-register");

  // 戻ろうとしても、確かめるまでは消えない
  await page.getByRole("link", { name: "最初の画面に戻る" }).click();
  await click(page, "やめる");
  await click(page, "この帳票を登録する");
  await heading(page, "「訪問時 健康観察票」を登録しました");
  const [[key, saved]] = site.documents;
  assert.match(key, /^forms\/form-/);
  assert.deepEqual([...site.assets.keys()], [saved.blank]);

  // 開き直しても残っていて、写真から見分けて読み取れる
  await page.reload();
  const entry = page.locator(".form-list li").filter({ hasText: "訪問時 健康観察票" });
  await entry.filter({ hasText: /記入欄 2件　版 1\.0/ }).waitFor();
  await pick(page, "visit.jpg", "image/jpeg", photo);
  await click(page, "この写真を読み取る");
  await heading(page, "読み取り結果の確認");
  assert.match(await page.locator(".form-name").innerText(), /訪問時 健康観察票　版 1\.0/);
  assert.match(await row(page, "field_2").locator(".ai-reading").innerText(), /「a」 → a\. 変わりなし/);
  const { prompt, images } = site.requests.at(-1)!;
  assert.match(prompt, /［画像1］\n\n上の画像が、書き写す対象の写真です。[\s\S]*［画像2］\n\n次は、見本の上で囲んだ範囲/);
  const { dominant } = await sharp(images[1]).stats();
  assert.ok(dominant.r > 200, "見本の画像が渡っている");
  const { data, info } = await sharp(images[1]).raw().toBuffer({ resolveWithObject: true });
  let red = 0;
  for (let index = 0; index < data.length; index += info.channels) if (data[index] > 180 && data[index + 1] < 60 && data[index + 2] < 70) red++;
  assert.ok(red > 1000, "記入欄の枠が描かれている");

  // 条件が合わなければ人が選ぶ
  await click(page, "別の写真を読み取る");
  printed = ["訪問時 健康観察票"];
  await pick(page, "visit.jpg", "image/jpeg", photo);
  await click(page, "この写真を読み取る");
  await page.getByText("条件がすべて合う帳票がありませんでした").waitFor();
  await click(page, "撮り直す・選び直す");

  // 見本はそのままで直すと、新しい版になる。同じ条件の帳票は登録できない
  await entry.getByRole("link", { name: "直す" }).click();
  await textbox(page, "帳票の名前").fill("健康観察票");
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".stage img")!.naturalWidth > 0);
  await click(page, "直した内容を保存する");
  await heading(page, "「健康観察票」を登録しました");
  await page.getByRole("link", { name: "最初の画面で読み取る" }).click();
  const edited = page.locator(".form-list li").filter({ hasText: "版 1.1" });
  await edited.waitFor();
  assert.equal(site.assets.size, 1);
  await screenshot(page, "web-3-forms", true);

  await edited.getByRole("button", { name: "削除" }).click();
  await click(page, "はい");
  await edited.waitFor({ state: "detached" });
  assert.deepEqual([site.documents.size, site.assets.size], [0, 0]);
  await page.close();
}

/** AIや保存場所を使えない場所で開いたとき */
async function unavailableFlow(browser: Browser) {
  const site = await start(() => ({ error: "not_granted" }));
  const page = await site.open(browser, PHONE, ["sample", "db", "assets", "downloads"]);
  await page.locator(".reader-notice.error").filter({ hasText: "AIを使えません" }).waitFor();
  await page.getByText("新しい帳票を登録できません").waitFor();
  assert.equal(await page.getByRole("link", { name: "PDF・写真から帳票を登録する" }).count(), 0);
  await click(page, "記入済みサンプルで試す");
  await click(page, "この写真を読み取る");
  await page.locator("main [role=alert]").filter({ hasText: "AIを使えません" }).waitFor();
  assert.equal(site.requests.length, 0);
  await page.close();
}

const browser = await chromium.launch();
const flows = { "読み取り・確認・保存": readFlow, "登録・見分け・修正・削除": registerFlow, 使えない場所: unavailableFlow };
await Promise.all(
  Object.entries(flows).map(async ([name, flow]) => {
    try {
      await flow(browser);
      console.log(`OK ${name}`);
    } catch (error) {
      console.error(`NG ${name}`, error);
      process.exitCode = 1;
    }
  }),
);
await browser.close();
for (const site of sites) site.close();
