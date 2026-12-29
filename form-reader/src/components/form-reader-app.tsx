"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReadResponse } from "@/app/api/read/route";
import type { FormRef } from "@/reader/definition";
import type { IdentifyResult } from "@/reader/identify";
import type { AiUsage } from "@/reader/types";
import type { ReaderStatus } from "@/server/config";
import type { RegisteredForm } from "@/server/form-store";
import type { Failure } from "@/server/http";
import { CameraScreen } from "./camera-screen";
import { FormChooser } from "./form-chooser";
import { FormList } from "./form-list";
import { fileTimestamp, findPhotoProblem, rotatePhoto } from "./photo-file";
import { camera, request, saveFile } from "./platform";
import { ReviewScreen } from "./review-screen";
import { ScreenHeading } from "./screen-heading";
import { UsageBar, type UsageEntry } from "./usage-bar";

interface Photo {
  blob: Blob;
  url: string;
}

interface Problem {
  message: string;
  detail?: string;
}

/** 実行中の処理。readingAs は読み取っている帳票の名前。null の間は、どの帳票かを見分けている */
interface Work {
  controller: AbortController;
  readingAs: string | null;
}

export function FormReaderApp(props: {
  forms: RegisteredForm[];
  brokenForms: string[];
  reader: ReaderStatus;
  registrationProblem?: string | null;
}) {
  const { forms, reader } = props;
  const [screen, setScreen] = useState<"start" | "camera" | "preview" | "choose" | "review">("start");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [result, setResult] = useState<ReadResponse | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [identified, setIdentified] = useState<IdentifyResult | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [usageLog, setUsageLog] = useState<UsageEntry[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const sampleForm = forms.find((form) => form.hasSample)?.definition;

  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.url) : undefined), [photo]);

  const acceptPhoto = async (blob: Blob) => {
    const message = await findPhotoProblem(blob);
    if (message) {
      setProblem({ message });
      setScreen((current) => (current === "camera" ? "start" : current));
      return;
    }
    setProblem(null);
    setIdentified(null);
    setPhoto({ blob, url: URL.createObjectURL(blob) });
    setScreen("preview");
  };

  const pickFile = () => fileInputRef.current!.click();

  const photoInput = {
    type: "file",
    accept: "image/jpeg,image/png",
    hidden: true,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = ""; // 同じ画像を選び直しても反応するように
      if (file) void acceptPhoto(file);
    },
  };

  const openSample = async () => {
    try {
      const response = await request(`/forms/${sampleForm!.formId}/${sampleForm!.version}/sample`);
      if (!response.ok) throw new Error();
      await acceptPhoto(await response.blob());
    } catch {
      setProblem({ message: "サンプルを読み込めませんでした。通信状態を確認して、もう一度選んでください。" });
    }
  };

  /** 帳票を見分けてから読み取る。form を渡すと、見分けずにその帳票として読み取る */
  const read = async (form: FormRef | null) => {
    if (!photo) return;
    const controller = new AbortController();
    const post = async <T,>(path: string, fields: Record<string, string>): Promise<T | null> => {
      const body = new FormData();
      body.set("photo", photo.blob, "photo");
      for (const [name, value] of Object.entries(fields)) body.set(name, value);
      const response = await request(path, { method: "POST", body, signal: controller.signal });
      const data = (await response.json()) as T | Failure;
      if (typeof data === "object" && data !== null && "error" in data) {
        setProblem(data.error);
        return null;
      }
      return data;
    };

    const record = (step: UsageEntry["step"], usage: AiUsage | null) => {
      if (usage) setUsageLog((log) => [...log, { photoUrl: photo.url, step, usage }]);
    };

    const titleOf = (found: IdentifyResult | null, ref: FormRef) =>
      found?.candidates.find((candidate) => candidate.formId === ref.formId)?.title ?? ref.formId;

    setWork({ controller, readingAs: form && titleOf(identified, form) });
    setProblem(null);
    try {
      let target = form;
      if (!target) {
        const found = await post<IdentifyResult>("/api/identify", {});
        if (!found) return;
        record("見分け", found.usage);
        setIdentified(found);
        if (!found.match) return setScreen("choose");
        target = found.match;
        setWork({ controller, readingAs: titleOf(found, target) });
      }
      const data = await post<ReadResponse>("/api/read", { formId: target.formId, version: target.version });
      if (!data) return;
      record("読み取り", data.result.usage);
      setResult(data);
      setScreen("review");
    } catch {
      if (!controller.signal.aborted) {
        setProblem({ message: "サーバーと通信できませんでした。通信状態を確認して、もう一度読み取ってください。" });
      }
    } finally {
      setWork(null);
    }
  };

  const savePhoto = () =>
    saveFile(photo!.blob, `photo-${fileTimestamp()}.${photo!.blob.type === "image/png" ? "png" : "jpg"}`).catch(() =>
      setProblem({ message: "写真を保存できませんでした。" }),
    );

  const restart = useCallback(() => {
    setPhoto(null);
    setResult(null);
    setIdentified(null);
    setProblem(null);
    setScreen("start");
  }, []);

  return (
    <>
      <header className="app-header">
        <h1>帳票の読み取り</h1>
      </header>
      <ReaderNotice reader={reader} />
      <UsageBar entries={usageLog} photoUrl={photo?.url ?? null} />

      <input {...photoInput} ref={fileInputRef} data-testid="file-input" />
      <input {...photoInput} ref={cameraInputRef} capture="environment" />

      <main className={screen === "review" ? "wide" : undefined}>
        {problem && (
          <div className="notice error" role="alert">
            <strong>{problem.message}</strong>
            {problem.detail && <pre>{problem.detail}</pre>}
          </div>
        )}

        {screen === "start" && (
          <>
          <section className="start">
            <ScreenHeading>記入済みの帳票を撮影してください</ScreenHeading>
            <p>用紙を平らな場所に置き、全体が写るように真上から撮ります。</p>
            {camera !== "none" && (
              <button
                type="button"
                className="button primary large"
                onClick={() => {
                  setProblem(null);
                  if (camera === "app") setScreen("camera");
                  else cameraInputRef.current!.click();
                }}
              >
                カメラで撮影する
              </button>
            )}
            <button type="button" className={`button large${camera === "none" ? " primary" : ""}`} onClick={pickFile}>画像を選ぶ</button>
            {sampleForm && <button type="button" className="button large" onClick={openSample}>記入済みサンプルで試す</button>}
            <p className="muted">画像は JPEG か PNG、15MB までです。どの帳票かは、印刷されている文字から見分けます。</p>
          </section>
          <FormList forms={forms} brokenForms={props.brokenForms} registrationProblem={props.registrationProblem} />
          </>
        )}

        {screen === "preview" && photo && (
          <section className="preview">
            <ScreenHeading>{work ? "読み取っています…" : "写真を確認してください"}</ScreenHeading>
            <p role="status">
              {work
                ? describeWork(work)
                : "四隅まで写っていて、文字がぶれずに読めますか。横向きのときは回転してください。"}
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element -- 端末内の写真（blob URL）なので最適化の対象外 */}
            <img src={photo.url} alt="読み取る帳票の写真" className={work ? "busy" : undefined} />
            {work ? (
              <button type="button" className="button" onClick={() => work.controller.abort()}>読み取りを中止する</button>
            ) : (
              <>
                <button type="button" className="button primary large" onClick={() => read(null)}>
                  {problem ? "もう一度読み取る" : "この写真を読み取る"}
                </button>
                <div className="button-row">
                  <button type="button" className="button" onClick={async () => acceptPhoto(await rotatePhoto(photo.blob))}>右に90°回転</button>
                  <button type="button" className="button" onClick={restart}>撮り直す・選び直す</button>
                </div>
                <button type="button" className="link" onClick={savePhoto}>
                  この写真を端末に保存
                </button>
              </>
            )}
          </section>
        )}

        {screen === "choose" && photo && identified && (
          <FormChooser
            identified={identified}
            mock={reader.mode === "mock"}
            readingAs={work?.readingAs ?? null}
            photoUrl={photo.url}
            onChoose={read}
            onAbort={() => work?.controller.abort()}
            onRestart={restart}
          />
        )}

        {screen === "review" && photo && result && (
          <ReviewScreen
            definition={result.definition}
            result={result.result}
            photoUrl={photo.url}
            onChangeForm={forms.length > 1 ? () => setScreen("choose") : null}
            onRestart={restart}
          />
        )}
      </main>

      {screen === "camera" && (
        <CameraScreen onCapture={acceptPhoto} onPickFile={pickFile} onClose={() => setScreen("start")} />
      )}
    </>
  );
}

function ReaderNotice({ reader }: { reader: ReaderStatus }) {
  if (reader.problem) return <p className="reader-notice error" role="alert">{reader.problem}</p>;
  if (reader.mode === "claude-ai") {
    return (
      <p className="reader-notice claude-ai" data-testid="reader-notice">
        <strong>試用ページ</strong>　このページを開いている人の Claude で読み取り、その人のアカウントの使用量を使います。使った量は claude.ai の「設定」の「使用量」で確かめられます。実在の人の記録ではなく、架空の内容で試してください。
      </p>
    );
  }
  return (
    <p className={`reader-notice ${reader.mode}`} data-testid="reader-notice">
      {reader.mode === "mock" ? (
        <><strong>モックで動作中</strong>　写真の内容は読まず、サンプル用の固定結果を表示します。</>
      ) : (
        <>
          <strong>実モデルで動作中</strong>　{reader.modelId}
          {reader.mode === "claude-code" && "　このPCの Claude Code を通して、ログイン中のアカウントの使用量を使います。"}
        </>
      )}
      {!reader.templateHtml && <strong>　比較用の設定: 見本を渡していません</strong>}
    </p>
  );
}

function describeWork({ readingAs }: Work): string {
  return readingAs
    ? `「${readingAs}」として読み取っています。1分ほどかかることがあります。`
    : "印刷されている文字から、どの帳票かを見分けています。そのままお待ちください。";
}
