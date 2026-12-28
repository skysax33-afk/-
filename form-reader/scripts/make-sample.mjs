// 記入済みサンプル写真を作る。正解データの値を、登録済みの form.html に手書き風フォントで書き込み、
// 机の上で撮ったように少し傾けて撮影する。帳票や正解データを変えたら `npm run make-sample` で作り直す。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const root = path.join(import.meta.dirname, "..");
const formDir = path.join(root, "forms/day-service-record/1.0");
const out = path.join(formDir, "samples/sample-01.jpg");

const html = await readFile(path.join(formDir, "form.html"), "utf8");
const { values } = JSON.parse(
  await readFile(path.join(formDir, "samples/sample-01.expected.json"), "utf8"),
);
const definition = JSON.parse(await readFile(path.join(formDir, "definition.json"), "utf8"));
// 記号を記入欄に書く選択肢は、id ではなく記号を書く
for (const field of definition.fields) {
  const code = field.options?.find((option) => option.id === values[field.id])?.code;
  if (code) values[field.id] = code;
}
const font = await readFile(
  path.join(root, "node_modules/@fontsource/yomogi/files/yomogi-japanese-400-normal.woff2"),
);
const latinFont = await readFile(
  path.join(root, "node_modules/@fontsource/yomogi/files/yomogi-latin-400-normal.woff2"),
);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 1333 }, deviceScaleFactor: 1.8 });
await page.setContent(html);
await page.addStyleTag({
  content: `
    @font-face { font-family: Pen; src: url(data:font/woff2;base64,${latinFont.toString("base64")}); unicode-range: U+0000-00FF; }
    @font-face { font-family: Pen; src: url(data:font/woff2;base64,${font.toString("base64")}); unicode-range: U+3000-9FFF, U+FF00-FFEF; }
    html { background: radial-gradient(circle at 30% 20%, #a78e72, #7c654d 80%); height: 100%; overflow: hidden; }
    body { width: 1000px; height: 1333px; display: grid; place-items: center; perspective: 3200px; }
    .sheet { margin: 0; flex: none; transform: rotateX(3deg) rotateY(-1.5deg) rotateZ(-1.1deg) scale(1.1); box-shadow: 0 6px 22px rgb(0 0 0 / .45); }
    .pen { font-family: Pen; color: #1d2733; font-size: 27pt; line-height: 1.15; display: inline-block; -webkit-text-stroke: .5px #1d2733; }
    .entry { text-align: center; } .entry.block, .entry.wide { text-align: left; }
    .entry.block .pen { font-size: 21pt; line-height: 1.7; }
    .answer .pen { font-size: 36pt; }
    .box { position: relative; }
    .tick { position: absolute; left: 0; top: -4.5mm; width: 9mm; height: 10mm; overflow: visible; }
    .shade { position: fixed; inset: 0; background: linear-gradient(115deg, rgb(255 244 220 / .10), rgb(20 20 40 / .20)); }
  `,
});
await page.evaluate((record) => {
  const write = (entry, text, tilt) => {
    const pen = document.createElement("span");
    pen.className = "pen";
    pen.textContent = text;
    pen.style.transform = `rotate(${tilt}deg)`;
    entry.append(pen);
    return pen;
  };
  let index = 0;
  for (const [id, value] of Object.entries(record)) {
    index += 1;
    if (value === null) continue;
    const cell = document.querySelector(`[data-field-id="${id}"]`);
    const tilt = ((index * 7) % 5) - 2;
    if (id === "usage_date") {
      const parts = String(value).split("-").map(Number);
      ["year", "month", "day"].forEach((part, i) =>
        write(cell.querySelector(`[data-part="${part}"]`), String(parts[i]), tilt),
      );
    } else if (id === "bathing") {
      cell.querySelector(`[data-option-id="${value}"] .box`).innerHTML =
        '<svg class="tick" viewBox="0 0 90 100"><path d="M8 58 Q22 70 30 88 Q46 40 84 10" fill="none" stroke="#1d2733" stroke-width="7" stroke-linecap="round"/></svg>';
    } else if (id === "blood_pressure_diastolic") {
      // 1の位をにじませ、「要確認」になる記入を再現する
      const pen = write(cell.querySelector(".entry"), String(value)[0], tilt);
      const smudge = document.createElement("span");
      smudge.textContent = String(value)[1];
      smudge.style.cssText =
        "display:inline-block;filter:blur(3.2px);transform:scaleX(1.25) skewX(-14deg);background:radial-gradient(ellipse,rgb(29 39 51 / .75),transparent 72%)";
      pen.append(smudge);
    } else {
      write(cell.querySelector(".entry"), String(value), id === "notes" ? -0.4 : tilt / 2);
    }
  }
  const shade = document.createElement("div");
  shade.className = "shade";
  document.body.append(shade);
}, values);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out, type: "jpeg", quality: 82 });
await browser.close();
console.log(`作成しました: ${path.relative(root, out)}`);
