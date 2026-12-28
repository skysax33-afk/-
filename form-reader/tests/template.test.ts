import assert from "node:assert/strict";
import { test } from "node:test";
import { findTemplateProblems } from "../src/reader/template";
import { loadFormTemplate } from "../src/server/form-store";
import { loadDefaultTemplate } from "./helpers";

const template = await loadDefaultTemplate();
const { definition, html } = template;

function problemsAfter(from: string, to: string): string[] {
  assert.ok(html.includes(from), `置き換え元がHTMLにない: ${from}`);
  return findTemplateProblems({ definition, html: html.replace(from, to) });
}

test("登録済みのHTMLと項目定義は一致している", () => {
  assert.deepEqual(findTemplateProblems(template), []);
});

test("食い違いを見つける", () => {
  assert.match(problemsAfter('data-field-id="notes"', 'data-field-id="memo"').join(), /「memo」が項目定義にありません.*「notes」がHTMLにありません/);
  assert.match(problemsAfter('data-field-id="meal_side"', 'data-field-id="meal_staple"').join(), /2つ以上/);
  assert.match(problemsAfter('aria-label="体温"', 'aria-label="脈拍"').join(), /表示名/);
  assert.match(problemsAfter(" ℃", " 度").join(), /単位/);
  assert.match(problemsAfter("<h1>通所介護 利用記録</h1>", "<h1>通所介護 日誌</h1>").join(), /見分ける条件「通所介護 利用記録」/);
  assert.match(problemsAfter("</span>未実施", "</span>中止").join(), /選択肢/);
  assert.match(problemsAfter('data-form-version="1.0"', 'data-form-version="2.0"').join(), /版/);
  assert.match(problemsAfter("</body>", '<script src="https://example.com/a.js"></script></body>').join(), /外部/);
});

test("記入欄と離れた選択肢の一覧も照合する", () => {
  assert.match(problemsAfter("b. 疲れやすく", "b. とても疲れやすく").join(), /「condition」の選択肢/);
  assert.match(problemsAfter(">c. 食欲", ">e. 食欲").join(), /「condition」の選択肢/);
  assert.match(problemsAfter('data-options-for="condition"', 'data-options-for="notes"').join(), /一覧「notes」/);

  // 一覧をページの末尾へ移しても、記号の書き方が違っても、対応が取れていれば問題なし
  const list = html.match(/<ol class="options"[\s\S]*?<\/ol>/)![0];
  const moved = html.replace(list, "").replace("</main>", `${list.replaceAll(/>([a-d])\. /g, ">($1) ")}</main>`);
  assert.deepEqual(findTemplateProblems({ definition, html: moved }), []);
});

test("登録のない帳票ID・版や、パスとして使えない指定は断る", async () => {
  for (const [formId, version] of [["day-service-record", "9.9"], ["unknown", "1.0"], ["../forms/day-service-record", "1.0"], ["day-service-record", ".."]]) {
    await assert.rejects(loadFormTemplate(formId, version), { code: "TEMPLATE_NOT_FOUND" });
  }
});
