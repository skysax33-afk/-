// ビルド済みのアプリをブラウザで操作する通しテスト。先に `npm run build` が必要。
// 実モデルの接続先は、ローカルの偽サーバーに置き換える（外部には送信しない）。
// 画面の画像がほしいときは、環境変数 E2E_SCREENSHOTS に保存先のフォルダーを指定する。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import sharp from "sharp";
import { DEFAULT_FORM, loadMockResponse } from "../../src/server/form-store";
import { answerIdentify, type FakeReply, loadExpected, loadSample, startFakeAnthropic } from "../helpers";
import { registerFlow, registerOnPhoneFlow } from "./register";
import { badge, click, DESKTOP, heading, PHONE, pick, row, screenshot, assertNoSidewaysScroll } from "./page";

const servers: ChildProcess[] = [];

async function startApp(env: Record<string, string>): Promise<string> {
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
  // .env.local の実際の設定やキーを使わないよう、関係する変数はすべてここで上書きする
  const clean = { READER_MODE: "mock", READER_MODEL_ID: "", ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: "", READER_TEMPLATE_HTML: "on", READER_FORMS_DIR: "", READER_CLAUDE_PATH: "" };
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, ...clean, ...env },
    stdio: ["ignore", "ignore", "inherit"],
  });
  servers.push(app);
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(url).then((response) => response.ok, () => false)) return url;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("アプリが起動しませんでした（先に npm run build を実行してください）");
}

const imageSize = (page: Page) =>
  page.locator(".preview img").evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });

/** モック: サンプル → 確認・修正 → JSON */
async function reviewFlow(browser: Browser, url: string) {
  const page = await browser.newPage({ ...PHONE, acceptDownloads: true });
  await page.goto(url);
  assert.match(await page.getByTestId("reader-notice").innerText(), /モックで動作中/);
  await assertNoSidewaysScroll(page);
  await screenshot(page, "1-start");

  await click(page, "記入済みサンプルで試す");
  await heading(page, "写真を確認してください");
  await screenshot(page, "2-preview");
  await click(page, "この写真を読み取る");
  await heading(page, "読み取り結果の確認");
  await assertNoSidewaysScroll(page);
  await screenshot(page, "3-review");

  // 空欄・要確認・数値の0が区別される
  assert.equal(await badge(page, "body_temperature"), "空欄");
  assert.equal(await badge(page, "blood_pressure_diastolic"), "要確認");
  assert.equal(await badge(page, "meal_side"), "読み取れた");
  assert.equal(await row(page, "meal_side").getByRole("textbox").inputValue(), "0");
  assert.equal(await page.locator("li.field.attention").count(), 1);
  // 別の記入欄に書いた記号が、一覧の選択肢に結び付く
  assert.match(await row(page, "condition").locator(".ai-reading").innerText(), /「c」 → c\. 食欲や活気がいつもより少なかった/);
  assert.ok(await row(page, "condition").getByRole("radio", { name: /^c\./ }).isChecked());

  // 要確認が残っていると確定できず、該当項目へ案内される
  await click(page, "確定する");
  await page.getByText("まだ確定できません").waitFor();
  assert.equal(await page.getByTestId("record-json").count(), 0);
  const diastolic = row(page, "blood_pressure_diastolic");
  assert.ok(await diastolic.getByRole("textbox").evaluate((input) => input === document.activeElement));
  await page.waitForTimeout(700); // スクロールが終わるのを待つ
  assert.ok(await diastolic.getByRole("textbox").isVisible());
  await screenshot(page, "4-guided");

  // 範囲外の値は確認済みにできない。直すと確認済みになり、初回の読み取りは残る
  await diastolic.getByRole("textbox").fill("7");
  await diastolic.getByRole("button", { name: "この値で確認済みにする" }).click();
  assert.match(await diastolic.locator(".field-error").innerText(), /20〜200/);
  await diastolic.getByRole("textbox").fill("78");
  await diastolic.getByRole("button", { name: "この値で確認済みにする" }).click();
  assert.equal(await badge(page, "blood_pressure_diastolic"), "確認済み");
  assert.match(await diastolic.locator(".ai-reading").innerText(), /要確認「7」/);

  await click(page, "確定する");
  const json = page.getByTestId("record-json");
  await json.waitFor();
  const record = JSON.parse(await json.innerText());
  assert.equal(record.formId, "day-service-record");
  assert.equal(record.version, "1.0");
  assert.deepEqual(record.values, await loadExpected());
  assert.strictEqual(record.values.meal_side, 0);
  assert.strictEqual(record.values.body_temperature, null);
  const [download] = await Promise.all([page.waitForEvent("download"), click(page, "JSONを保存")]);
  assert.deepEqual(JSON.parse(await readFile(await download.path(), "utf8")), record);
  await assertNoSidewaysScroll(page);
  await page.waitForTimeout(700);
  await screenshot(page, "5-record");

  // 読み取れた項目も直せる。直した時点で確定は取り消され、確認し直すまで確定できない
  await row(page, "condition").getByRole("radio", { name: /^b\./ }).check();
  assert.equal(await json.count(), 0);
  assert.equal(await badge(page, "condition"), "変更あり・未確認");
  await row(page, "condition").getByRole("button", { name: "この値で確認済みにする" }).click();
  await row(page, "notes").getByRole("button", { name: "空欄にする" }).click();
  assert.equal(await badge(page, "notes"), "確認済み（空欄）");
  await click(page, "確定する");
  const edited = JSON.parse(await json.innerText());
  assert.deepEqual([edited.values.condition, edited.values.notes], ["tired", null]);
  assert.deepEqual(edited.confirmedByPerson, ["blood_pressure_diastolic", "condition", "notes"]);

  await click(page, "別の写真を読み取る");
  await heading(page, "記入済みの帳票を撮影してください");
  await page.close();
}

/** 画像の選び直しと、使えない画像 */
async function photoFlow(browser: Browser, url: string) {
  const page = await browser.newPage(PHONE);
  await page.goto(url);
  const sample = await loadSample();
  const alert = page.locator("main [role=alert]");

  await pick(page, "memo.jpg", "image/jpeg", Buffer.from("これは画像ではありません"));
  await alert.filter({ hasText: "読み取れない形式" }).waitFor();
  await pick(page, "broken.jpg", "image/jpeg", Buffer.from(sample.subarray(0, 300)));
  await alert.filter({ hasText: "画像を開けませんでした" }).waitFor();
  await pick(page, "huge.jpg", "image/jpeg", Buffer.concat([sample, Buffer.alloc(16 * 1024 * 1024)]));
  await alert.filter({ hasText: "容量が大きすぎます" }).waitFor();

  // 選び直すとエラーが消えて先へ進める。横長の写真は回転できる
  const landscape = await sharp({ create: { width: 640, height: 480, channels: 3, background: "white" } }).png().toBuffer();
  await pick(page, "first.png", "image/png", landscape);
  await heading(page, "写真を確認してください");
  assert.equal(await alert.count(), 0);
  assert.deepEqual(await imageSize(page), [640, 480]);
  await click(page, "右に90°回転");
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".preview img")!.naturalWidth === 480);
  await click(page, "撮り直す・選び直す");
  await pick(page, "second.jpg", "image/jpeg", sample);
  await heading(page, "写真を確認してください");
  assert.deepEqual(await imageSize(page), [1800, 2399]);
  await page.close();

  // サーバー側でも同じ検査をする
  const post = async (photo: Buffer | null, formId = DEFAULT_FORM.formId, version = DEFAULT_FORM.version) => {
    const body = new FormData();
    if (photo) body.set("photo", new Blob([new Uint8Array(photo)]), "photo");
    body.set("formId", formId);
    body.set("version", version);
    const response = await fetch(`${url}/api/read`, { method: "POST", body });
    return [response.status, (await response.json()).error?.code];
  };
  assert.deepEqual(await post(sample.subarray(0, 40_000)), [422, "PHOTO_UNREADABLE"]);
  assert.deepEqual(await post(Buffer.from("GIF89a")), [415, "PHOTO_UNSUPPORTED"]);
  assert.deepEqual(await post(Buffer.concat([sample, Buffer.alloc(16 * 1024 * 1024)])), [413, "PHOTO_TOO_LARGE"]);
  assert.deepEqual(await post(null), [400, "PHOTO_MISSING"]);
  assert.deepEqual(await post(sample, "day-service-record", "2.0"), [404, "TEMPLATE_NOT_FOUND"]);
}

/** 撮影画面（偽のカメラ映像を使う） */
async function cameraFlow(url: string) {
  const directory = await mkdtemp(path.join(tmpdir(), "form-reader-"));
  const video = path.join(directory, "camera.mjpeg");
  await sharp(await loadSample()).resize(960, 1280, { fit: "cover" }).jpeg().toFile(video);
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
  });
  try {
    const page = await browser.newPage(PHONE);
    await page.addInitScript(() => {
      const devices = navigator.mediaDevices;
      const open = devices.getUserMedia.bind(devices);
      const log = { requests: [] as unknown[], tracks: [] as MediaStreamTrack[] };
      Object.assign(window, { cameraLog: log });
      devices.getUserMedia = async (constraints) => {
        log.requests.push(constraints!.video);
        const stream = await open(constraints);
        log.tracks.push(...stream.getTracks());
        return stream;
      };
    });
    const trackStates = () =>
      page.evaluate(() => (window as unknown as { cameraLog: { tracks: MediaStreamTrack[] } }).cameraLog.tracks.map((t) => t.readyState));
    const shutter = page.getByRole("button", { name: "撮影する", exact: true });
    const openCamera = async () => {
      await click(page, "カメラで撮影する");
      await page.locator(".shutter:enabled").waitFor();
    };

    await page.goto(url);
    await openCamera();
    const request = await page.evaluate(() => (window as unknown as { cameraLog: { requests: { facingMode: unknown }[] } }).cameraLog.requests[0]);
    assert.deepEqual(request.facingMode, { ideal: "environment" });
    const guide = (await page.locator(".camera-guide").boundingBox())!;
    const frame = (await page.locator(".camera-frame").boundingBox())!;
    assert.ok(Math.abs(guide.width / guide.height - 210 / 297) < 0.005, "ガイド枠がA4縦の比率");
    assert.ok(guide.x > frame.x && guide.y > frame.y && guide.x + guide.width < frame.x + frame.width, "ガイド枠が映像の内側");
    await screenshot(page, "6-camera");
    await page.getByLabel("ガイド枠").uncheck();
    assert.equal(await page.locator(".camera-guide").count(), 0);

    // 閉じても、撮影しても、カメラが止まる
    await click(page, "閉じる");
    assert.deepEqual(await trackStates(), ["ended"]);
    await openCamera();
    const [width, height] = await page.locator("video").evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight]);
    await shutter.click();
    await heading(page, "写真を確認してください");
    assert.deepEqual(await imageSize(page), [width, height], "フレーム全体が写真になる");
    assert.deepEqual(await trackStates(), ["ended", "ended"]);
    await click(page, "この写真を読み取る");
    await heading(page, "読み取り結果の確認");

    // カメラを使えないときは理由を出し、画像の選択へ進める
    const blocked = await browser.newPage(PHONE);
    await blocked.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("", "NotAllowedError"));
    });
    await blocked.goto(url);
    await click(blocked, "カメラで撮影する");
    await blocked.getByText("カメラの使用が許可されていません").waitFor();
    await pick(blocked, "sample.jpg", "image/jpeg", await loadSample());
    await heading(blocked, "写真を確認してください");
  } finally {
    await browser.close();
    await rm(directory, { recursive: true });
  }
}

/** 実モデルの設定不足・失敗と再試行・中止（接続先は偽サーバー） */
async function anthropicFlow(browser: Browser, url: string, requests: unknown[], setReply: (reply: FakeReply, identified?: boolean) => void) {
  const page = await browser.newPage(DESKTOP);
  await page.goto(url);
  assert.match(await page.getByTestId("reader-notice").innerText(), /実モデルで動作中.*test-model/);
  await click(page, "記入済みサンプルで試す");

  // 帳票を見分けている途中で中止すると、エラーを出さずに写真の確認へ戻る
  setReply({ delayMs: 8000 });
  await click(page, "この写真を読み取る");
  await click(page, "読み取りを中止する");
  await heading(page, "写真を確認してください");
  assert.equal(await page.locator("main [role=alert]").count(), 0);
  const cancelled = requests.length;

  setReply({ status: 500 });
  await click(page, "この写真を読み取る");
  await page.getByText("AIの接続先で障害が起きています").waitFor();
  setReply({ text: "読めませんでした" });
  await click(page, "もう一度読み取る");
  await page.getByText("AIの返却を読み取り結果として使えませんでした").waitFor();
  await screenshot(page, "7-error");

  // 見分けたあとの読み取りで失敗しても、もう一度読み取れる
  setReply({ status: 529 }, true);
  await click(page, "もう一度読み取る");
  await page.getByText("AIが混み合っているか").waitFor();
  setReply({ text: await loadMockResponse(DEFAULT_FORM.formId, DEFAULT_FORM.version) }, true);
  await click(page, "もう一度読み取る");
  await heading(page, "読み取り結果の確認");
  assert.match(await page.locator(".form-name").innerText(), /通所介護 利用記録　版 1\.0/);
  assert.equal(requests.length - cancelled, 6, "失敗2回と、見分け・読み取りの組が2回");
  await assertNoSidewaysScroll(page);
  await screenshot(page, "8-desktop");
  await page.close();
}

/** Claude Code での読み取りと、使用量の表示（claude コマンドは偽物） */
async function claudeCodeFlow(browser: Browser, url: string) {
  const page = await browser.newPage(PHONE);
  await page.goto(url);
  assert.match(await page.getByTestId("reader-notice").innerText(), /ログイン中のアカウントの使用量を使います/);
  const usage = page.getByTestId("usage");
  assert.equal(await usage.count(), 0, "使う前は出さない");
  await click(page, "記入済みサンプルで試す");
  await click(page, "この写真を読み取る");
  await heading(page, "読み取り結果の確認");
  assert.match(await usage.locator("summary").innerText(), /この写真 13,460\s+合計 13,460/);
  await usage.locator("summary").click();
  assert.match(await usage.innerText(), /この写真の見分け\s+1\s+3,230\s+500[\s\S]*この写真の読み取り\s+1\s+9,230\s+500/);
  assert.match(await usage.innerText(), /5時間の枠 6%（.*に回復）、1週間の枠 42%/);
  await assertNoSidewaysScroll(page);
  await screenshot(page, "13-usage");

  // 次の写真では、その写真の分は数え直し、合計は続ける
  await click(page, "別の写真を読み取る");
  assert.match(await usage.locator("summary").innerText(), /^トークン使用量\s+合計 13,460$/);
  await click(page, "記入済みサンプルで試す");
  await click(page, "この写真を読み取る");
  await heading(page, "読み取り結果の確認");
  assert.match(await usage.locator("summary").innerText(), /この写真 13,460\s+合計 26,920/);
  await page.close();
}

async function missingKeyFlow(browser: Browser, url: string) {
  const page = await browser.newPage(PHONE);
  await page.goto(url);
  await page.getByText("実モデルの設定が足りません: ANTHROPIC_API_KEY").waitFor();
  await click(page, "記入済みサンプルで試す");
  await click(page, "この写真を読み取る");
  await page.locator("main [role=alert]").filter({ hasText: "ANTHROPIC_API_KEY" }).waitFor();
  assert.ok(await page.getByRole("button", { name: "もう一度読み取る" }).isVisible());
  await page.close();
}

async function printFlow(browser: Browser, url: string) {
  const page = await browser.newPage(DESKTOP);
  await page.goto(url);
  const [form] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "未記入の帳票を開く" }).click()]);
  await form.waitForLoadState();
  assert.equal(await form.locator("[data-field-id]").count(), 10);
  const pdf = (await form.pdf({ preferCSSPageSize: true })).toString("latin1");
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 1, "1ページに収まる");
  assert.match(pdf, /MediaBox\s*\[0 0 59[45]\S* 84[12]/, "A4縦");
  await form.close();
  await page.close();
}

let reply: FakeReply = {};
/** true なら、帳票の見分けには正しく答え、読み取りにだけ reply を返す */
let identified = false;
const api = await startFakeAnthropic((body) => (identified && answerIdentify(body, ["通所介護 利用記録"])) || reply);
const formsDir = await mkdtemp(path.join(tmpdir(), "form-reader-"));
for (const name of ["a", "b"]) await cp("forms", path.join(formsDir, name), { recursive: true });
const registerApi = await startFakeAnthropic((body) => registerReply(body));
let registerReply: (body: unknown) => FakeReply = () => ({});
const browser = await chromium.launch();
try {
  const anthropic = { READER_MODE: "anthropic", READER_MODEL_ID: "test-model" };
  const [mockUrl, modelUrl, noKeyUrl, registerUrl, phoneUrl, claudeCodeUrl] = await Promise.all([
    startApp({}),
    startApp({ ...anthropic, ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: api.url }),
    startApp(anthropic),
    startApp({ ...anthropic, ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: registerApi.url, READER_FORMS_DIR: path.join(formsDir, "a") }),
    startApp({ READER_FORMS_DIR: path.join(formsDir, "b") }),
    startApp({ READER_MODE: "claude-code", READER_MODEL_ID: "test-model", READER_CLAUDE_PATH: path.resolve("tests/fake-claude.mjs") }),
  ]);
  const flows: Record<string, Promise<void>> = {
    "確認・修正・JSON出力": reviewFlow(browser, mockUrl),
    "画像の選び直しと使えない画像": photoFlow(browser, mockUrl),
    撮影画面: cameraFlow(mockUrl),
    "読み取りの失敗と再試行": anthropicFlow(browser, modelUrl, api.requests, (next, answer = false) => {
      reply = next;
      identified = answer;
    }),
    "APIキーの設定不足": missingKeyFlow(browser, noKeyUrl),
    印刷用の帳票: printFlow(browser, mockUrl),
    "PDFから登録・見分け・修正・削除": registerFlow(browser, registerUrl, registerApi.requests, (next) => (registerReply = next)),
    "スマホで写真から登録": registerOnPhoneFlow(browser, phoneUrl),
    "Claude Code と使用量の表示": claudeCodeFlow(browser, claudeCodeUrl),
  };
  const results = await Promise.allSettled(Object.values(flows));
  Object.keys(flows).forEach((name, index) => {
    const result = results[index];
    console.log(`${result.status === "fulfilled" ? "OK" : "NG"} ${name}`);
    if (result.status === "rejected") {
      console.error(result.reason);
      process.exitCode = 1;
    }
  });
} finally {
  await browser.close();
  api.close();
  registerApi.close();
  for (const server of servers) server.kill();
  await rm(formsDir, { recursive: true });
}
