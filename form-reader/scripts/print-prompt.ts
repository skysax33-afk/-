// AIに渡す入力（写真と見本画像以外）を、そのまま確認・転記できる形で表示する。TypeScript を使わない組み込み先への引き継ぎ用。
//   npm run -s prompt                          「通所介護 利用記録」の読み取り
//   npm run -s prompt -- <帳票ID> <版>         ほかの帳票の読み取り
//   npm run -s prompt -- --no-html             見本なしの読み取り
//   npm run -s prompt -- --identify            登録済みのどの帳票かの見分け
import { parseArgs } from "node:util";
import { buildIdentifyInput, collectConditions } from "../src/reader/identify";
import { buildModelInput, type ModelInput } from "../src/reader/prompt";
import { assertTemplateConsistent } from "../src/reader/template";
import { DEFAULT_FORM, listForms, loadFormTemplate } from "../src/server/form-store";

const image = { mediaType: "image/jpeg" as const, base64: "", width: 0, height: 0 };

async function main() {
  const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: { "no-html": { type: "boolean" }, identify: { type: "boolean" } },
  });
  if (options.identify) {
    const { forms } = await listForms();
    return print(buildIdentifyInput(image, collectConditions(forms.map((form) => form.definition))));
  }
  const [formId, version] = positionals.length > 0 ? positionals : [DEFAULT_FORM.formId, DEFAULT_FORM.version];
  const template = await loadFormTemplate(formId, version ?? "");
  assertTemplateConsistent(template);
  print(buildModelInput({ template, photo: image, guide: template.guideImage && image, includeTemplateHtml: !options["no-html"] }));
}

function print(input: ModelInput) {
  console.log(`===== システムプロンプト =====\n${input.system}`);
  const images = ["（ここに写真を画像として入れる）", "（ここに guide.jpg を画像として入れる）"];
  input.parts.forEach((part, index) => {
    console.log(`\n===== ユーザーメッセージ ${index + 1}/${input.parts.length} =====`);
    console.log(part.type === "image" ? images.shift() : part.text);
  });
  console.log(`\n===== 返却JSONのスキーマ =====\n${JSON.stringify(input.outputSchema, null, 2)}`);
}

main().catch((error: Error & { detail?: string }) => {
  console.error([error.message, error.detail].filter(Boolean).join("\n"));
  process.exitCode = 1;
});
