// 同じ写真を「HTMLあり」と「HTMLなし」で実モデルに読み取らせ、正解データと項目ごとに比べる。
//   npm run compare -- <写真> [<写真> ...] --expected <正解データ.json> [--repeat 回数]
// 引数なしなら、記入済みサンプルで比べる。結果は画面に出すだけで、保存しない。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import type { FieldValue } from "../src/reader/field-value";
import { readForm } from "../src/reader/read-form";
import type { AiUsage } from "../src/reader/types";
import { classify, type Outcome, OUTCOMES } from "../src/review/compare";
import { createModel, describeReader } from "../src/server/config";
import { loadFormTemplate } from "../src/server/form-store";

const SAMPLE = "forms/day-service-record/1.0/samples/sample-01";

async function main() {
  const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: { expected: { type: "string" }, repeat: { type: "string", default: "1" } },
  });
  const photos = positionals.length > 0 ? positionals : [`${SAMPLE}.jpg`];
  if (positionals.length > 0 && !options.expected) throw new Error("--expected で正解データを指定してください。");
  const repeat = Number(options.repeat);
  if (!Number.isInteger(repeat) || repeat < 1) throw new Error("--repeat には 1 以上の整数を指定してください。");

  const reader = describeReader();
  if (reader.problem) throw new Error(reader.problem);
  if (reader.mode === "mock") {
    throw new Error("モックは写真もHTMLも見ないため、比較になりません。.env.local で READER_MODE を claude-code か anthropic にしてください。");
  }

  const expected = JSON.parse(await readFile(options.expected ?? `${SAMPLE}.expected.json`, "utf8")) as {
    formId: string;
    version: string;
    values: Record<string, FieldValue | null>;
  };
  const template = await loadFormTemplate(expected.formId, expected.version);
  const missing = template.definition.fields.filter((field) => !(field.id in expected.values));
  if (missing.length > 0) throw new Error(`正解データに項目がありません: ${missing.map((field) => field.id).join(", ")}`);
  const model = await createModel(template.definition);

  for (const file of photos) {
    const photo = await readFile(file);
    const columns: { name: string; outcomes: Outcome[]; cells: string[]; usage: AiUsage | null }[] = [];
    for (let round = 1; round <= repeat; round++) {
      const pair = await Promise.all(
        [true, false].map(async (includeTemplateHtml) => {
          const { fields, usage } = await readForm({ photo, template, model, includeTemplateHtml });
          const outcomes = fields.map((reading) => classify(reading, expected.values[reading.id]));
          return {
            name: `HTML${includeTemplateHtml ? "あり" : "なし"}${repeat > 1 ? ` ${round}回目` : ""}`,
            outcomes,
            usage,
            cells: fields.map((reading, index) =>
              outcomes[index] === "正解" ? "正解" : `${outcomes[index]}（${reading.rawText ?? "文字なし"}）`,
            ),
          };
        }),
      );
      columns.push(...pair);
    }

    console.log(`\n## ${path.basename(file)}（モデル: ${reader.modelId}）\n`);
    const header = ["項目", "正解データ", ...columns.map((column) => column.name)];
    const rows = template.definition.fields.map((field, index) => [
      field.label,
      String(expected.values[field.id] ?? "（空欄）"),
      ...columns.map((column) => column.cells[index]),
    ]);
    const totals = OUTCOMES.map((outcome) => [
      `**${outcome}の件数**`,
      "",
      ...columns.map((column) => String(column.outcomes.filter((value) => value === outcome).length)),
    ]);
    const tokens = (["inputTokens", "outputTokens"] as const).map((key) => [
      `${key === "inputTokens" ? "入力" : "出力"}トークン`,
      "",
      ...columns.map((column) => column.usage?.[key].toLocaleString("ja-JP") ?? "不明"),
    ]);
    for (const line of [header, header.map(() => "---"), ...rows, ...totals, ...tokens]) console.log(`| ${line.join(" | ")} |`);
  }
}

main().catch((error: Error & { detail?: string }) => {
  console.error([error.message, error.detail].filter(Boolean).join("\n"));
  process.exitCode = 1;
});
