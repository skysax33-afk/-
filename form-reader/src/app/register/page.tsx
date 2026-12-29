import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RegisterScreen } from "@/components/register/register-screen";
import { ReadError } from "@/reader/errors";
import { loadLayout } from "@/server/form-store";

export const metadata: Metadata = { title: "帳票の登録" };

/** /register で新しく登録、/register?form=<帳票ID> で登録済みの帳票を直す */
export default async function Page({ searchParams }: PageProps<"/register">) {
  const { form } = await searchParams;
  if (form === undefined) return <RegisterScreen base={null} />;
  const formId = String(form);
  const saved = await loadLayout(formId).catch((error) => {
    if (error instanceof ReadError && error.code === "TEMPLATE_NOT_FOUND") notFound();
    throw error;
  });
  return <RegisterScreen base={{ formId, ...saved, imageUrl: `/forms/${formId}/${saved.version}/blank` }} />;
}
