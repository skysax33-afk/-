"use client";

import { useEffect, useRef, useState } from "react";
import { guideSize } from "./camera-guide";
import { canvasToJpeg } from "./photo-file";

type CameraState = { status: "starting" } | { status: "ready"; ratio: number } | { status: "failed"; message: string };

export function CameraScreen(props: { onCapture: (photo: Blob) => void; onPickFile: () => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<CameraState>({ status: "starting" });
  const [showGuide, setShowGuide] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let closed = false;
    const video = videoRef.current!;

    openCamera().then(
      async (opened) => {
        stream = opened;
        // 許可を待つ間に画面が閉じられていたら、すぐに止める
        if (closed) return stopStream(opened);
        opened.getVideoTracks()[0].addEventListener("ended", () => {
          if (!closed) setCamera({ status: "failed", message: "カメラが停止しました。もう一度カメラを開いてください。" });
        });
        video.srcObject = opened;
        await video.play().catch(() => undefined);
      },
      (error: unknown) => {
        if (!closed) setCamera({ status: "failed", message: cameraErrorMessage(error) });
      },
    );

    return () => {
      closed = true;
      video.srcObject = null;
      if (stream) stopStream(stream);
    };
  }, [attempt]);

  const updateRatio = () => {
    const video = videoRef.current!;
    if (video.videoWidth > 0) setCamera({ status: "ready", ratio: video.videoWidth / video.videoHeight });
  };

  // ガイド枠で切り抜かず、写っている範囲をすべて残す
  const capture = async () => {
    const video = videoRef.current!;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    props.onCapture(await canvasToJpeg(canvas));
  };

  const ratio = camera.status === "ready" ? camera.ratio : 3 / 4;
  const guide = guideSize(ratio);

  return (
    <section className="camera" role="dialog" aria-modal="true" aria-label="帳票を撮影">
      <p className="camera-hint" role="status">
        {camera.status === "starting" && "カメラを準備しています…"}
        {camera.status === "ready" &&
          (showGuide ? "用紙の四隅を枠の角に合わせ、用紙全体が写る位置で撮影してください" : "用紙全体と四隅が写る位置で撮影してください")}
      </p>
      <div className="camera-stage">
        <div className="camera-frame" style={{ "--ratio": ratio } as React.CSSProperties} hidden={camera.status === "failed"}>
          <video ref={videoRef} playsInline muted autoPlay onLoadedMetadata={updateRatio} onResize={updateRatio} />
          {showGuide && camera.status === "ready" && (
            <div className="camera-guide" style={{ width: `${guide.width}%`, height: `${guide.height}%` }} aria-hidden="true">
              <i /><i /><i /><i />
            </div>
          )}
        </div>
        {camera.status === "failed" && (
          <div className="camera-error" role="alert">
            <p>{camera.message}</p>
            <button type="button" className="button primary" onClick={props.onPickFile}>画像を選ぶ</button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setCamera({ status: "starting" });
                setAttempt(attempt + 1);
              }}
            >
              もう一度カメラを開く
            </button>
          </div>
        )}
      </div>
      <div className="camera-controls">
        <button type="button" className="button on-dark" onClick={props.onClose}>閉じる</button>
        <button type="button" className="shutter" onClick={capture} disabled={camera.status !== "ready"} aria-label="撮影する" />
        <label className="guide-toggle">
          <input type="checkbox" checked={showGuide} onChange={(event) => setShowGuide(event.target.checked)} />
          ガイド枠
        </label>
      </div>
    </section>
  );
}

async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices) throw new DOMException("", "InsecureContextError");
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1920 } },
  });
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function cameraErrorMessage(error: unknown): string {
  switch (error instanceof DOMException ? error.name : "") {
    case "InsecureContextError":
      return "この接続ではカメラを使えません（HTTPS で開く必要があります）。「画像を選ぶ」からは、スマホの標準カメラで撮った写真を使えます。";
    case "NotAllowedError":
      return "カメラの使用が許可されていません。ブラウザの設定でこのサイトのカメラを許可するか、画像を選んでください。";
    case "NotFoundError":
    case "OverconstrainedError":
      return "使えるカメラが見つかりません。画像を選んでください。";
    case "NotReadableError":
      return "カメラをほかのアプリが使っている可能性があります。閉じてからもう一度開くか、画像を選んでください。";
    default:
      return "カメラを開けませんでした。もう一度開くか、画像を選んでください。";
  }
}
