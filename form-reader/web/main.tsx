// claude.ai のページとして動かすときの入口。画面と読み取りの処理は src/ のものを使い、サーバーの役目だけをこのフォルダーのファイルに差し替える。
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { FormReaderApp } from "../src/components/form-reader-app";
import { type RegisteredBase, RegisterScreen } from "../src/components/register/register-screen";
import { ReadError } from "../src/reader/errors";
import "../src/app/globals.css";
import { checkReader, describeReader } from "./config";
import { builtInForms, findRegistrationProblem, listForms, loadLayout } from "./form-store";
import { onNavigate } from "./next";
import "./web.css";

type Place = { screen: "home" } | { screen: "register"; base: RegisteredBase | null; key: number };

function Page() {
  const [place, setPlace] = useState<Place>({ screen: "home" });
  const [forms, setForms] = useState(() => ({ forms: builtInForms(), broken: [] as string[] }));
  const [reader, setReader] = useState(describeReader);
  const [registrationProblem, setRegistrationProblem] = useState<string | null>("登録した帳票を確かめています…");

  useEffect(() => {
    const showHome = async () => {
      setPlace({ screen: "home" });
      try {
        setForms(await listForms());
        setRegistrationProblem(await findRegistrationProblem());
      } catch (error) {
        setRegistrationProblem(messageOf(error));
      }
    };
    const showRegister = async (formId: string | null) => {
      try {
        const base = formId === null ? null : { formId, ...(await loadLayout(formId)) };
        setPlace({ screen: "register", base, key: Date.now() });
        window.scrollTo({ top: 0 });
      } catch (error) {
        setRegistrationProblem(messageOf(error));
      }
    };
    onNavigate((path) => {
      const { pathname, searchParams } = new URL(path, "https://page.invalid");
      void (pathname === "/register" ? showRegister(searchParams.get("form")) : showHome());
    });
    void showHome();
    void checkReader().then(setReader);
  }, []);

  if (place.screen === "register") return <RegisterScreen key={place.key} base={place.base} />;
  return <FormReaderApp forms={forms.forms} brokenForms={forms.broken} reader={reader} registrationProblem={registrationProblem} />;
}

const messageOf = (error: unknown) => (error instanceof ReadError ? error.message : "登録した帳票を開けませんでした。ページを読み込み直してください。");

createRoot(document.getElementById("app")!).render(<Page />);
