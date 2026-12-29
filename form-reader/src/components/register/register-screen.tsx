"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormRef } from "@/reader/definition";
import {
  draftToLayout,
  type FieldDraft,
  findFormIdProblem,
  type FormDraft,
  layoutToDraft,
  newField,
  newMark,
  type RegionDraft,
  sortRegions,
} from "@/registration/draft";
import type { FormLayout } from "@/registration/layout";
import { type PageText, textInRect } from "@/registration/page-text";
import type { Rect } from "@/registration/rect";
import type { Failure } from "@/server/http";
import { fileTimestamp, rotatePhoto } from "../photo-file";
import { askConfirm, request } from "../platform";
import { ScreenHeading } from "../screen-heading";
import { RegionItem } from "./region-panel";
import { RegionStage, type StageBox } from "./region-stage";
import { openSampleFile, type SampleFile, SampleFileError } from "./sample-file";

/** 囲んでいる見本。blob が null なら、登録済みの版の見本をそのまま使っている */
interface Sample {
  url: string;
  blob: Blob | null;
  texts: PageText[];
  file: SampleFile | null;
  pageNumber: number;
}

/** これから囲むもの。options のときは、指定した項目の選択肢の一覧 */
type Tool = { kind: "mark" } | { kind: "field" } | { kind: "options"; key: string };

/** 直す元の帳票。imageUrl は、登録済みの見本の場所 */
export type RegisteredBase = FormRef & { layout: FormLayout; imageUrl: string };

export function RegisterScreen({ base }: { base: RegisteredBase | null }) {
  const router = useRouter();
  const [sample, setSample] = useState<Sample | null>(() =>
    base && { url: base.imageUrl, blob: null, texts: [], file: null, pageNumber: 1 },
  );
  const [draft, setDraft] = useState<FormDraft>(() => (base ? layoutToDraft(base.layout) : { title: "", regions: [] }));
  const [formId, setFormId] = useState(base?.formId ?? "");
  const [tool, setTool] = useState<Tool>(base ? { kind: "field" } : { kind: "mark" });
  const [selected, setSelected] = useState<string | null>(null);
  /** 囲んだばかりの枠。続けて次を囲めるように、押して選ぶまでは動かせない */
  const [created, setCreated] = useState<{ key: string; focus: boolean } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [changed, setChanged] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
  const [saved, setSaved] = useState<FormRef | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);

  useEffect(() => () => (sample?.blob ? URL.revokeObjectURL(sample.url) : undefined), [sample]);

  useEffect(() => {
    if (!changed || saved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, saved]);

  const regions = sortRegions(draft.regions);
  const { problems } = checked ? draftToLayout(draft) : { problems: [] };
  const formIdProblem = checked ? findFormIdProblem(formId) : null;
  const problemsOf = (key: string | null) => problems.filter((problem) => problem.key === key).map((problem) => problem.message);
  const tags = numberRegions(regions);

  const update = (next: Partial<FormDraft>) => {
    setDraft({ ...draft, ...next });
    setChanged(true);
  };
  const updateRegion = (key: string, change: Partial<RegionDraft>) =>
    update({ regions: draft.regions.map((region) => (region.key === key ? ({ ...region, ...change } as RegionDraft) : region)) });

  const showPage = async (file: SampleFile, pageNumber: number) => {
    const { image, texts } = await file.openPage(pageNumber);
    setSample({ url: URL.createObjectURL(image), blob: image, texts, file, pageNumber });
  };

  const run = async (task: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (caught) {
      setError({ message: caught instanceof SampleFileError ? caught.message : fallback });
    } finally {
      setBusy(false);
    }
  };

  const openFile = (file: File) =>
    run(async () => {
      await showPage(await openSampleFile(file), 1);
      if (!formId) setFormId(`form-${fileTimestamp()}`);
      if (base) setChanged(true);
    }, "見本を開けませんでした。もう一度選んでください。");

  const draw = (rect: Rect) => {
    const text = textInRect(sample!.texts, rect);
    if (tool.kind === "options") {
      const region = draft.regions.find((candidate) => candidate.key === tool.key) as FieldDraft;
      updateRegion(tool.key, { optionsRect: rect, ...(text && !region.options.trim() && { options: text }) });
      setSelected(tool.key);
      setCreated({ key: tool.key, focus: false });
      setTool({ kind: "field" });
      return;
    }
    const key = `new-${nextKey.current++}`;
    const line = text.replaceAll("\n", " ");
    const region = tool.kind === "mark" ? newMark(key, rect, line) : newField(key, rect, draft.regions);
    update({ regions: [...draft.regions, region], ...(tool.kind === "mark" && !draft.title.trim() && { title: line }) });
    setSelected(key);
    // 指で操作する端末では、囲むたびにキーボードが出て見本が隠れないようにする
    setCreated({ key, focus: window.matchMedia("(pointer: fine)").matches });
  };

  const changeRect = (key: string, rect: Rect) =>
    key.startsWith("options:") ? updateRegion(key.slice("options:".length), { optionsRect: rect }) : updateRegion(key, { rect });

  const save = async () => {
    const result = draftToLayout(draft);
    setChecked(true);
    if (!result.layout) {
      const first = result.problems.find((problem) => problem.key !== null);
      if (first) setSelected(first.key);
      return;
    }
    if (findFormIdProblem(formId)) return;
    await run(async () => {
      const body = new FormData();
      body.set("formId", formId);
      body.set("baseVersion", base?.version ?? "");
      body.set("layout", JSON.stringify(result.layout));
      if (sample!.blob) body.set("photo", sample!.blob, "photo");
      const response = await request("/api/forms", { method: "PUT", body });
      const data = (await response.json()) as FormRef | Failure;
      if ("error" in data) setError(data.error);
      else setSaved(data);
    }, "サーバーと通信できませんでした。通信状態を確認して、もう一度保存してください。");
  };

  const boxes = regions.flatMap((region): StageBox[] => {
    const box: StageBox = {
      key: region.key,
      rect: region.rect,
      kind: region.kind,
      tag: tags.get(region.key)!,
      printed: region.kind === "mark" || region.type === "check",
      invalid: problemsOf(region.key).length > 0,
    };
    if (region.kind !== "field" || region.type !== "code" || !region.optionsRect) return [box];
    return [{ ...box, key: `options:${region.key}`, rect: region.optionsRect, kind: "options", tag: `${box.tag}の選択肢`, printed: true, invalid: false }, box];
  });

  return (
    <>
      <header className="app-header">
        <h1>{base ? "帳票の登録を直す" : "帳票の登録"}</h1>
        <Link
          href="/"
          onNavigate={async (event) => {
            if (!changed || saved) return;
            event.preventDefault();
            if (await askConfirm("登録していない内容は消えます。最初の画面に戻りますか。")) router.push("/");
          }}
        >
          最初の画面に戻る
        </Link>
      </header>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        hidden
        data-testid="sample-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void openFile(file);
        }}
      />

      <main className={sample && !saved ? "wide" : undefined}>
        {error && (
          <div className="notice error" role="alert">
            <strong>{error.message}</strong>
            {error.detail && <pre>{error.detail}</pre>}
          </div>
        )}

        {saved && (
          <section className="start">
            <ScreenHeading>「{draft.title.trim()}」を登録しました</ScreenHeading>
            <p>記入欄 {regions.filter((region) => region.kind === "field").length}件、版 {saved.version} です。記入した帳票を撮影すると、見分ける条件からこの帳票として読み取ります。</p>
            <Link href="/" className="button primary large">最初の画面で読み取る</Link>
          </section>
        )}

        {!sample && !saved && (
          <section className="start">
            <ScreenHeading>未記入の見本を選んでください</ScreenHeading>
            <p>帳票のPDFか写真を開き、その上で記入欄を囲んで「利用者名」「体温」などの意味を付けます。</p>
            <button type="button" className="button primary large" disabled={busy} onClick={() => fileInputRef.current!.click()}>
              {busy ? "開いています…" : "PDF・写真を選ぶ"}
            </button>
            <p className="muted">見本の画像はこのアプリに保存され、読み取りのときにAIにも送られます。実在の人の記入がない、未記入のものを使ってください。</p>
          </section>
        )}

        {sample && !saved && (
          <section className="register">
            <div className="stage-pane">
              <div className="tools" role="group" aria-label="囲むもの">
                <button type="button" className="tool for-mark" aria-pressed={tool.kind === "mark"} onClick={() => setTool({ kind: "mark" })}>見分ける条件</button>
                <button type="button" className="tool for-field" aria-pressed={tool.kind !== "mark"} onClick={() => setTool({ kind: "field" })}>記入欄</button>
              </div>
              <p className="tool-hint" role="status">{hint(tool, tags)}</p>
              <RegionStage
                imageUrl={sample.url}
                boxes={boxes}
                selected={selected}
                adjustable={selected !== created?.key}
                zoom={zoom}
                panning={panning && zoom > 1}
                onSelect={(key) => {
                  setCreated(null);
                  setSelected(key);
                }}
                onDraw={draw}
                onChange={changeRect}
              />
              <div className="button-row">
                <button type="button" className="button" onClick={() => setZoom(zoom === 3 ? 1 : zoom + 1)}>{zoom === 3 ? "元の大きさ" : "拡大"}</button>
                {zoom > 1 && (
                  <button type="button" className="button" aria-pressed={panning} onClick={() => setPanning(!panning)}>
                    {panning ? "囲む操作に戻す" : "見本を動かす"}
                  </button>
                )}
                {sample.file && sample.file.pageCount > 1 && (
                  <label className="page-picker">
                    ページ
                    <select
                      value={sample.pageNumber}
                      disabled={busy}
                      onChange={(event) => run(() => showPage(sample.file!, Number(event.target.value)), "ページを開けませんでした。")}
                    >
                      {Array.from({ length: sample.file.pageCount }, (_, index) => <option key={index} value={index + 1}>{index + 1} / {sample.file!.pageCount}</option>)}
                    </select>
                  </label>
                )}
                {sample.blob && draft.regions.length === 0 && sample.texts.length === 0 && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const image = await rotatePhoto(sample.blob!);
                        await showPage({ pageCount: 1, openPage: async () => ({ image, texts: [] }) }, 1);
                      }, "見本を回転できませんでした。")
                    }
                  >
                    右に90°回転
                  </button>
                )}
                <button type="button" className="link" disabled={busy} onClick={() => fileInputRef.current!.click()}>見本を差し替える</button>
              </div>
            </div>

            <div className="register-body">
              <label className="stacked">
                帳票の名前
                <input autoComplete="off" placeholder="例: 通所介護 利用記録" value={draft.title} onChange={(event) => update({ title: event.target.value })} />
              </label>
              <RegionList
                title="見分ける条件"
                note="必ず印刷されている題名や様式番号など。写真ですべて見つかると、この帳票とみなします。"
                empty="まだありません。「見分ける条件」を選んで、題名などを囲んでください。"
              >
                {regions.filter((region) => region.kind === "mark").map(renderItem)}
              </RegionList>
              <RegionList
                title="記入欄"
                note="手で書き込む場所。番号は、上から下、左から右の順に付きます。"
                empty="まだありません。「記入欄」を選んで、書き込む場所を囲んでください。"
              >
                {regions.filter((region) => region.kind === "field").map(renderItem)}
              </RegionList>

              <details open={formIdProblem !== null || undefined}>
                <summary>帳票ID</summary>
                <p className="muted">JSONに入る帳票の名前です。登録したあとは変えられません。</p>
                <input aria-label="帳票ID" autoComplete="off" spellCheck={false} value={formId} disabled={base !== null} onChange={(event) => setFormId(event.target.value.trim())} />
                {formIdProblem && <p className="field-error" role="alert">{formIdProblem}</p>}
              </details>

              {(problems.length > 0 || formIdProblem) && (
                <div className="notice warn" role="alert">
                  <strong>まだ登録できません。</strong>
                  <ul>
                    {problemsOf(null).map((message) => <li key={message}>{message}</li>)}
                    {regions.filter((region) => problemsOf(region.key).length > 0).map((region) => (
                      <li key={region.key}>
                        <button type="button" className="link" onClick={() => setSelected(region.key)}>
                          {region.kind === "mark" ? "見分ける条件" : "記入欄"} {tags.get(region.key)} を直す
                        </button>
                      </li>
                    ))}
                    {formIdProblem && <li>{formIdProblem}</li>}
                  </ul>
                </div>
              )}
              <button type="button" className="button primary large" disabled={busy} onClick={save}>
                {busy ? "保存しています…" : base ? "直した内容を保存する" : "この帳票を登録する"}
              </button>
            </div>
          </section>
        )}
      </main>
    </>
  );

  function renderItem(region: RegionDraft) {
    return (
      <RegionItem
        key={region.key}
        region={region}
        tag={tags.get(region.key)!}
        selected={selected === region.key || selected === `options:${region.key}`}
        focus={created?.key === region.key && created.focus}
        problems={problemsOf(region.key)}
        choosingOptions={tool.kind === "options" && tool.key === region.key}
        onSelect={() => {
          setCreated(null);
          setSelected(selected === region.key ? null : region.key);
        }}
        onChange={(change) => updateRegion(region.key, change)}
        onRemove={() => {
          update({ regions: draft.regions.filter((other) => other.key !== region.key) });
          setSelected(null);
          if (tool.kind === "options") setTool({ kind: "field" });
        }}
        onChooseOptions={() => setTool(tool.kind === "options" ? { kind: "field" } : { kind: "options", key: region.key })}
      />
    );
  }
}

function RegionList(props: { title: string; note: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="region-list">
      <h2>{props.title}</h2>
      <p className="muted">{props.children.length > 0 ? props.note : props.empty}</p>
      {props.children.length > 0 && <ol>{props.children}</ol>}
    </section>
  );
}

/** 見分ける条件は A・B…、記入欄は 1・2… と番号を付ける */
function numberRegions(regions: RegionDraft[]): Map<string, string> {
  const marks = regions.filter((region) => region.kind === "mark");
  const fields = regions.filter((region) => region.kind === "field");
  return new Map([
    ...marks.map((region, index) => [region.key, String.fromCharCode(65 + index)] as const),
    ...fields.map((region, index) => [region.key, String(index + 1)] as const),
  ]);
}

function hint(tool: Tool, tags: Map<string, string>): string {
  if (tool.kind === "mark") return "題名や様式番号など、この帳票に必ず印刷されている文字をドラッグで囲みます。囲んだ枠は、押すと直せます。";
  if (tool.kind === "options") return `記入欄 ${tags.get(tool.key)} の選択肢が並んでいる範囲をドラッグで囲みます。`;
  return "手で書き込む場所を1か所ずつドラッグで囲み、意味を付けます。囲んだ枠は、押すと直せます。";
}
