// AIに渡す入力（写真以外）を、そのまま確認・転記できる形で表示する。TypeScript を使わない組み込み先への引き継ぎ用。
//   npm run -s prompt                 未記入HTMLあり
//   npm run -s prompt -- --no-html    未記入HTMLなし
import { buildModelInput } from "../src/reader/prompt";
import { assertTemplateConsistent } from "../src/reader/template";
import { DEFAULT_FORM, loadFormTemplate } from "../src/server/form-store";

async function main() {
  const template = await loadFormTemplate(DEFAULT_FORM.formId, DEFAULT_FORM.version);
  assertTemplateConsistent(template);
  const input = buildModelInput({
    template,
    photo: { mediaType: "image/jpeg", base64: "", width: 0, height: 0 },
    includeTemplateHtml: !process.argv.includes("--no-html"),
  });
  console.log(`===== システムプロンプト =====\n${input.system}`);
  input.parts.forEach((part, index) => {
    console.log(`\n===== ユーザーメッセージ ${index + 1}/${input.parts.length} =====`);
    console.log(part.type === "image" ? "（ここに写真を画像として入れる）" : part.text);
  });
  console.log(`\n===== 返却JSONのスキーマ =====\n${JSON.stringify(input.outputSchema, null, 2)}`);
}

void main();
