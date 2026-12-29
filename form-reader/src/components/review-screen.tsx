"use client";

import { useEffect, useRef, useState } from "react";
import type { FieldDefinition, FormDefinition } from "@/reader/definition";
import { type FieldValue, formatFieldValue, formatOption, parseFieldValue } from "@/reader/field-value";
import type { FieldReading, ReadResult } from "@/reader/types";
import {
  buildConfirmedRecord,
  type Confirmation,
  type ConfirmedRecord,
  initialConfirmations,
  unconfirmedFields,
} from "@/review/review";
import { fileTimestamp } from "./photo-file";
import { askConfirm, saveFile } from "./platform";
import { ScreenHeading } from "./screen-heading";

const toDraft = (value: FieldValue | null | undefined) => (value == null ? "" : String(value));

export function ReviewScreen(props: {
  definition: FormDefinition;
  result: ReadResult;
  photoUrl: string;
  /** 帳票の見分けが違っていたときに、選び直す。ほかに帳票がなければ null */
  onChangeForm: (() => void) | null;
  onRestart: () => void;
}) {
  const { definition, result } = props;
  const [confirmations, setConfirmations] = useState(() => initialConfirmations(result.fields));
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(result.fields.map((reading) => [reading.id, initialDraft(definition, reading)])),
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [askToConfirm, setAskToConfirm] = useState(false);
  const [record, setRecord] = useState<ConfirmedRecord | null>(null);

  // 要確認のままの項目と、書き換えたあとまだ確認済みにしていない項目
  const unconfirmed = new Set(unconfirmedFields(definition, confirmations).map((field) => field.id));
  const pending = definition.fields.filter(
    (field) => unconfirmed.has(field.id) || drafts[field.id] !== toDraft(confirmations[field.id]?.value),
  );

  const changeDraft = (id: string, draft: string) => {
    setDrafts({ ...drafts, [id]: draft });
    setErrors({ ...errors, [id]: undefined });
    setRecord(null);
  };

  const confirm = (id: string, value: FieldValue | null) => {
    setConfirmations({ ...confirmations, [id]: { value, by: "person" } });
    changeDraft(id, toDraft(value));
  };

  const confirmDraft = (field: FieldDefinition) => {
    const parsed = parseFieldValue(field, drafts[field.id]);
    if (parsed.ok) confirm(field.id, parsed.value);
    else setErrors({ ...errors, [field.id]: parsed.reason });
  };

  const finalize = () => {
    if (pending.length > 0) {
      setAskToConfirm(true);
      goToField(pending[0].id);
      return;
    }
    setRecord(buildConfirmedRecord(definition, result, confirmations, new Date()));
  };

  /** 確認した内容が消える操作の前に確かめる */
  const leave = async (question: string, go: () => void) => {
    const edited = Object.values(confirmations).some((confirmation) => confirmation?.by === "person");
    if (!edited || record || (await askConfirm(`確認した内容は消えます。${question}`))) go();
  };

  return (
    <section className="review">
      <PhotoPane url={props.photoUrl} />
      <div className="review-body">
        <ScreenHeading>読み取り結果の確認</ScreenHeading>
        <p className="form-name">
          <span>帳票: <strong>{definition.title}</strong>　版 {definition.version}</span>
          {props.onChangeForm && (
            <button type="button" className="link" onClick={() => leave("別の帳票として読み直しますか。", props.onChangeForm!)}>違う帳票として読み直す</button>
          )}
        </p>
        <p>
          写真と見比べて、違うところを直してください。
          {pending.length > 0 ? <strong className="count">確認が必要: {pending.length}件</strong> : "すべての項目を確定できます。"}
        </p>
        {result.warnings.map((warning) => <p key={warning} className="notice warn">{warning}</p>)}

        <ol className="fields">
          {definition.fields.map((field, index) => (
            <FieldRow
              key={field.id}
              field={field}
              reading={result.fields[index]}
              confirmation={confirmations[field.id]}
              draft={drafts[field.id]}
              pending={pending.includes(field)}
              error={errors[field.id]}
              onDraft={(draft) => changeDraft(field.id, draft)}
              onConfirm={() => confirmDraft(field)}
              onBlank={() => confirm(field.id, null)}
              onUndo={() => changeDraft(field.id, toDraft(confirmations[field.id]?.value))}
            />
          ))}
        </ol>

        <div className="finalize">
          {askToConfirm && pending.length > 0 && (
            <div className="notice warn" role="alert">
              <strong>まだ確定できません。次の項目を確認してください。</strong>
              <ul>
                {pending.map((field) => (
                  <li key={field.id}>
                    <button type="button" className="link" onClick={() => goToField(field.id)}>{field.label}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" className="button primary large" onClick={finalize}>確定する</button>
          <button type="button" className="button" onClick={() => leave("別の写真に切り替えますか。", props.onRestart)}>別の写真を読み取る</button>
        </div>
        {record && <RecordPanel record={record} />}
      </div>
    </section>
  );
}

/** 要確認の項目は、文章のときだけ読めた文字を入れておく。数字などは一部だけ読めた値を確定しないよう空にする。 */
function initialDraft(definition: FormDefinition, reading: FieldReading): string {
  if (reading.status !== "needs_review") return toDraft(reading.value);
  const field = definition.fields.find((candidate) => candidate.id === reading.id);
  return field?.type === "text" ? (reading.rawText ?? "") : "";
}

function goToField(id: string) {
  const row = document.getElementById(`row-${id}`);
  row?.scrollIntoView({ behavior: "smooth", block: "start" });
  row?.querySelector<HTMLElement>("input, textarea")?.focus({ preventScroll: true });
}

function PhotoPane({ url }: { url: string }) {
  const [zoom, setZoom] = useState(1);
  return (
    <div className="photo-pane">
      <div className="photo-scroll" tabIndex={0} role="group" aria-label="帳票の写真（拡大すると動かせます）">
        {/* eslint-disable-next-line @next/next/no-img-element -- 端末内の写真（blob URL）なので最適化の対象外 */}
        <img src={url} alt="読み取った帳票の写真" style={{ width: `${zoom * 100}%` }} />
      </div>
      <button type="button" className="button zoom" onClick={() => setZoom(zoom === 3 ? 1 : zoom + 1)}>
        {zoom === 3 ? "元の大きさ" : "拡大"}
      </button>
    </div>
  );
}

function FieldRow(props: {
  field: FieldDefinition;
  reading: FieldReading;
  confirmation: Confirmation | null;
  draft: string;
  pending: boolean;
  error?: string;
  onDraft: (draft: string) => void;
  onConfirm: () => void;
  onBlank: () => void;
  onUndo: () => void;
}) {
  const { field, confirmation, pending, error } = props;
  const status = describeStatus(props.confirmation, pending);
  return (
    <li id={`row-${field.id}`} className={`field ${status.tone}`} data-field-id={field.id}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) props.onConfirm();
        }}
      >
        <div className="field-head">
          <span className="field-label" id={`label-${field.id}`}>{field.label}</span>
          <span className="badge">{status.label}</span>
        </div>
        <AiReading field={field} reading={props.reading} />
        <FieldEditor field={field} draft={props.draft} error={error} onDraft={props.onDraft} />
        {error && <p className="field-error" id={`error-${field.id}`} role="alert">{error}</p>}
        <div className="button-row">
          {pending && <button type="submit" className="button confirm">この値で確認済みにする</button>}
          {pending && confirmation && <button type="button" className="button" onClick={props.onUndo}>変更を取り消す</button>}
          {!confirmation && <button type="button" className="button" onClick={props.onBlank}>空欄で確認済みにする</button>}
          {confirmation && !pending && confirmation.value !== null && (
            <button type="button" className="link" onClick={props.onBlank}>空欄にする</button>
          )}
        </div>
      </form>
    </li>
  );
}

function describeStatus(confirmation: Confirmation | null, pending: boolean): { label: string; tone: string } {
  if (!confirmation) return { label: "要確認", tone: "attention" };
  if (pending) return { label: "変更あり・未確認", tone: "attention" };
  if (confirmation.by === "person") return { label: confirmation.value === null ? "確認済み（空欄）" : "確認済み", tone: "confirmed" };
  return confirmation.value === null ? { label: "空欄", tone: "blank" } : { label: "読み取れた", tone: "read" };
}

/** AIの初回読み取り。担当者が直したあとも変わらない。 */
function AiReading({ field, reading }: { field: FieldDefinition; reading: FieldReading }) {
  return (
    <p className="ai-reading">
      <span>AIの初回読み取り</span>
      {reading.status === "blank" && "空欄"}
      {reading.status === "read" && (
        <>「{reading.rawText}」 → {formatFieldValue(field, reading.value!)}</>
      )}
      {reading.status === "needs_review" && (
        <>要確認{reading.rawText === null ? "（読めた文字なし）" : `「${reading.rawText}」`}<em>{reading.reason}</em></>
      )}
    </p>
  );
}

function FieldEditor(props: { field: FieldDefinition; draft: string; error?: string; onDraft: (draft: string) => void }) {
  const { field, draft } = props;
  const common = {
    "aria-labelledby": `label-${field.id}`,
    "aria-invalid": props.error ? true : undefined,
    "aria-describedby": props.error ? `error-${field.id}` : undefined,
  };
  if (field.type === "choice") {
    return (
      <div className={`choices${field.options.some((option) => option.code) ? " listed" : ""}`} role="radiogroup" {...common}>
        {field.options.map((option) => (
          <label key={option.id}>
            <input
              type="radio"
              name={field.id}
              value={option.id}
              checked={draft === option.id}
              onChange={() => props.onDraft(option.id)}
            />
            {formatOption(option)}
          </label>
        ))}
      </div>
    );
  }
  if (field.type === "text" && field.multiline) {
    return <textarea rows={3} value={draft} onChange={(event) => props.onDraft(event.target.value)} {...common} />;
  }
  return (
    <span className="input-with-unit">
      <input
        type={field.type === "date" ? "date" : "text"}
        inputMode={field.type === "number" ? (field.decimals > 0 ? "decimal" : "numeric") : undefined}
        autoComplete="off"
        value={draft}
        onChange={(event) => props.onDraft(event.target.value)}
        className={field.type}
        {...common}
      />
      {field.type === "number" && field.unit}
    </span>
  );
}

function RecordPanel({ record }: { record: ConfirmedRecord }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const json = JSON.stringify(record, null, 2);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setMessage("コピーしました");
    } catch {
      setMessage("コピーできませんでした。JSONを保存するか、下の文字を選択してください");
    }
  };

  const save = () =>
    saveFile(new Blob([json], { type: "application/json" }), `${record.formId}_${record.version}_${fileTimestamp(new Date(record.confirmedAt))}.json`).catch(() =>
      setMessage("保存できませんでした。「コピー」を使ってください"),
    );

  return (
    <section className="record">
      <h3 ref={headingRef} tabIndex={-1}>確定しました</h3>
      <p>帳票ID・版と確認後の値です。null は空欄を表します。</p>
      <div className="button-row">
        <button type="button" className="button primary" onClick={save}>JSONを保存</button>
        <button type="button" className="button" onClick={copy}>コピー</button>
        <span role="status">{message}</span>
      </div>
      <pre data-testid="record-json">{json}</pre>
    </section>
  );
}
