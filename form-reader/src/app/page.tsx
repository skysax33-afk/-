import { connection } from "next/server";
import { FormReaderApp } from "@/components/form-reader-app";
import { describeReader } from "@/server/config";
import { listForms } from "@/server/form-store";

export default async function Page() {
  // 環境変数の切り替えや帳票の登録を、ビルドし直さなくても画面に反映する
  await connection();
  const { forms, broken } = await listForms();
  return <FormReaderApp forms={forms} brokenForms={broken} reader={describeReader()} />;
}
