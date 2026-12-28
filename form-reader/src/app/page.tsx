import { connection } from "next/server";
import { FormReaderApp } from "@/components/form-reader-app";
import { describeReader } from "@/server/config";
import { DEFAULT_FORM, loadFormTemplate } from "@/server/form-store";

export default async function Page() {
  // 環境変数の切り替えを、ビルドし直さなくても画面に反映する
  await connection();
  const { definition } = await loadFormTemplate(DEFAULT_FORM.formId, DEFAULT_FORM.version);
  return <FormReaderApp definition={definition} reader={describeReader()} />;
}
