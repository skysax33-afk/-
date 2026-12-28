import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { preparePhoto } from "../src/reader/photo";
import { MAX_PHOTO_BYTES } from "../src/reader/photo-format";
import { loadSample } from "./helpers";

// 左上だけ赤い横長の画像
const landscape = sharp({ create: { width: 400, height: 200, channels: 3, background: "white" } }).composite([
  { input: { create: { width: 100, height: 100, channels: 3, background: "red" } }, left: 0, top: 0 },
]);

test("EXIFの回転を画素に反映し、メタデータを残さない", async () => {
  // orientation 6 = 表示するときに時計回りに90度回す（スマホを縦に構えた写真で付く）
  const rotated = await landscape.clone().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const photo = await preparePhoto(rotated);
  assert.deepEqual([photo.width, photo.height], [200, 400]);
  const output = sharp(Buffer.from(photo.base64, "base64"));
  const metadata = await output.metadata();
  assert.equal(metadata.orientation, undefined);
  assert.equal(metadata.exif, undefined);
  const topRight = await output.extract({ left: 150, top: 20, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(topRight[0] > 200 && topRight[1] < 80, "左上の赤が右上に来る");
});

test("PNGを受け付け、大きな画像は縦横比を保って縮小する", async () => {
  const png = await sharp({ create: { width: 3000, height: 4000, channels: 3, background: "white" } }).png().toBuffer();
  const photo = await preparePhoto(png);
  assert.deepEqual([photo.mediaType, photo.width, photo.height], ["image/jpeg", 1932, 2576]);
});

test("使えない画像を理由ごとに断る", async () => {
  const sample = await loadSample();
  const gif = Buffer.from("GIF89a".padEnd(100, "\0"));
  await assert.rejects(preparePhoto(new Uint8Array()), { code: "PHOTO_MISSING" });
  await assert.rejects(preparePhoto(gif), { code: "PHOTO_UNSUPPORTED" });
  await assert.rejects(preparePhoto(sample.subarray(0, 40_000)), { code: "PHOTO_UNREADABLE" });
  await assert.rejects(preparePhoto(new Uint8Array(MAX_PHOTO_BYTES + 1)), { code: "PHOTO_TOO_LARGE" });
});
