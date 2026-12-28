"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReadFailure } from "@/app/api/read/route";
import type { FormDefinition } from "@/reader/definition";
import type { ReadResult } from "@/reader/types";
import type { ReaderStatus } from "@/server/config";
import { CameraScreen } from "./camera-screen";
import { downloadBlob, fileTimestamp, findPhotoProblem, rotatePhoto } from "./photo-file";
import { ReviewScreen } from "./review-screen";

interface Photo {
  blob: Blob;
  url: string;
}

interface Problem {
  message: string;
  detail?: string;
}

export function FormReaderApp({ definition, reader }: { definition: FormDefinition; reader: ReaderStatus }) {
  const [screen, setScreen] = useState<"start" | "camera" | "preview" | "review">("start");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [result, setResult] = useState<ReadResult | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [reading, setReading] = useState<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formPath = `/forms/${definition.formId}/${definition.version}`;

  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.url) : undefined), [photo]);

  const acceptPhoto = async (blob: Blob) => {
    const message = await findPhotoProblem(blob);
    if (message) {
      setProblem({ message });
      setScreen((current) => (current === "camera" ? "start" : current));
      return;
    }
    setProblem(null);
    setPhoto({ blob, url: URL.createObjectURL(blob) });
    setScreen("preview");
  };

  const pickFile = () => fileInputRef.current!.click();

  const openSample = async () => {
    try {
      const response = await fetch(`${formPath}/sample`);
      if (!response.ok) throw new Error();
      await acceptPhoto(await response.blob());
    } catch {
      setProblem({ message: "サンプルを読み込めませんでした。通信状態を確認して、もう一度選んでください。" });
    }
  };

  const read = async () => {
    if (!photo) return;
    const controller = new AbortController();
    setReading(controller);
    setProblem(null);
    try {
      const body = new FormData();
      body.set("photo", photo.blob, "photo");
      body.set("formId", definition.formId);
      body.set("version", definition.version);
      const response = await fetch("/api/read", { method: "POST", body, signal: controller.signal });
      const data = (await response.json()) as ReadResult | ReadFailure;
      if ("error" in data) {
        setProblem(data.error);
      } else {
        setResult(data);
        setScreen("review");
      }
    } catch {
      if (!controller.signal.aborted) {
        setProblem({ message: "サーバーと通信できませんでした。通信状態を確認して、もう一度読み取ってください。" });
      }
    } finally {
      setReading(null);
    }
  };

  const restart = useCallback(() => {
    setPhoto(null);
    setResult(null);
    setProblem(null);
    setScreen("start");
  }, []);

  return (
    <>
      <header className="app-header">
        <div>
          <h1>帳票の読み取り</h1>
          <p>
            {definition.title}
            <span className="form-id">{definition.formId}　版 {definition.version}</span>
          </p>
        </div>
        <a href={formPath} target="_blank" rel="noreferrer">印刷用の帳票を開く</a>
      </header>
      <ReaderNotice reader={reader} />

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png"
        hidden
        data-testid="file-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = ""; // 同じ画像を選び直しても反応するように
          if (file) void acceptPhoto(file);
        }}
      />

      <main className={screen === "review" ? "wide" : undefined}>
        {problem && (
          <div className="notice error" role="alert">
            <strong>{problem.message}</strong>
            {problem.detail && <pre>{problem.detail}</pre>}
          </div>
        )}

        {screen === "start" && (
          <section className="start">
            <ScreenHeading>記入済みの帳票を撮影してください</ScreenHeading>
            <p>用紙を平らな場所に置き、全体が写るように真上から撮ります。</p>
            <button type="button" className="button primary large" onClick={() => { setProblem(null); setScreen("camera"); }}>
              カメラで撮影する
            </button>
            <button type="button" className="button large" onClick={pickFile}>画像を選ぶ</button>
            <button type="button" className="button large" onClick={openSample}>記入済みサンプルで試す</button>
            <p className="muted">画像は JPEG か PNG、15MB までです。</p>
          </section>
        )}

        {screen === "preview" && photo && (
          <section className="preview">
            <ScreenHeading>{reading ? "読み取っています…" : "写真を確認してください"}</ScreenHeading>
            <p role="status">
              {reading
                ? "そのままお待ちください。1分ほどかかることがあります。"
                : "四隅まで写っていて、文字がぶれずに読めますか。横向きのときは回転してください。"}
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element -- 端末内の写真（blob URL）なので最適化の対象外 */}
            <img src={photo.url} alt="読み取る帳票の写真" className={reading ? "busy" : undefined} />
            {reading ? (
              <button type="button" className="button" onClick={() => reading.abort()}>読み取りを中止する</button>
            ) : (
              <>
                <button type="button" className="button primary large" onClick={read}>
                  {problem ? "もう一度読み取る" : "この写真を読み取る"}
                </button>
                <div className="button-row">
                  <button type="button" className="button" onClick={async () => acceptPhoto(await rotatePhoto(photo.blob))}>右に90°回転</button>
                  <button type="button" className="button" onClick={restart}>撮り直す・選び直す</button>
                </div>
                <button type="button" className="link" onClick={() => downloadBlob(photo.blob, `photo-${fileTimestamp()}.${photo.blob.type === "image/png" ? "png" : "jpg"}`)}>
                  この写真を端末に保存
                </button>
              </>
            )}
          </section>
        )}

        {screen === "review" && photo && result && (
          <ReviewScreen definition={definition} result={result} photoUrl={photo.url} onRestart={restart} />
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
  return (
    <p className={`reader-notice ${reader.mode}`} data-testid="reader-notice">
      {reader.mode === "mock" ? (
        <><strong>モックで動作中</strong>　写真の内容は読まず、サンプル用の固定結果を表示します。</>
      ) : (
        <><strong>実モデルで動作中</strong>　{reader.modelId}</>
      )}
      {!reader.templateHtml && <strong>　比較用の設定: 未記入HTMLを渡していません</strong>}
    </p>
  );
}

/** 画面が切り替わったら見出しに移動し、読み上げでも切り替わりが分かるようにする */
export function ScreenHeading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);
  return <h2 ref={ref} tabIndex={-1}>{children}</h2>;
}
