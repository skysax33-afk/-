"use client";

import { useEffect, useRef } from "react";
import type { DraftFieldType, FieldDraft, MarkDraft, RegionDraft } from "@/registration/draft";

const TYPES: { type: DraftFieldType; label: string }[] = [
  { type: "text", label: "文字（名前など短いもの）" },
  { type: "multiline", label: "文章（特記事項など）" },
  { type: "number", label: "数値" },
  { type: "date", label: "日付" },
  { type: "check", label: "チェック欄（1つ選ぶ）" },
  { type: "code", label: "記号を書く欄（a・b・c…）" },
];

interface ItemProps<T extends RegionDraft> {
  region: T;
  /** 囲んだばかりの枠なら、すぐ入力できるようにする */
  focus: boolean;
  onChange: (change: Partial<T>) => void;
}

/** 囲んだ枠の一覧。選んだ枠だけ開いて、意味を入力する。 */
export function RegionItem(props: {
  region: RegionDraft;
  tag: string;
  selected: boolean;
  focus: boolean;
  problems: string[];
  /** この項目の選択肢の一覧を囲んでいる途中か */
  choosingOptions: boolean;
  onSelect: () => void;
  onChange: (change: Partial<MarkDraft> | Partial<FieldDraft>) => void;
  onRemove: () => void;
  onChooseOptions: () => void;
}) {
  const { region, selected, problems } = props;
  const itemRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const name = region.kind === "mark" ? region.text : region.label;

  return (
    <li ref={itemRef} className={`region-item for-${region.kind}${problems.length > 0 ? " attention" : ""}`}>
      <button type="button" className="region-head" aria-expanded={selected} onClick={props.onSelect}>
        <span className="region-tag">{props.tag}</span>
        <span className="region-name">{name.trim() || "（未入力）"}</span>
        {region.kind === "field" && <span className="region-type">{TYPES.find(({ type }) => type === region.type)!.label.split("（")[0]}</span>}
      </button>
      {problems.map((problem) => <p key={problem} className="field-error" role="alert">{problem}</p>)}
      {selected && (
        <div className="region-form">
          {region.kind === "mark" ? (
            <label className="stacked">
              印刷されている文字
              <input
                autoFocus={props.focus}
                autoComplete="off"
                value={region.text}
                onChange={(event) => props.onChange({ text: event.target.value })}
              />
            </label>
          ) : (
            <FieldForm
              region={region}
              focus={props.focus}
              onChange={props.onChange}
              choosingOptions={props.choosingOptions}
              onChooseOptions={props.onChooseOptions}
            />
          )}
          <button type="button" className="link" onClick={props.onRemove}>この枠を消す</button>
        </div>
      )}
    </li>
  );
}

function FieldForm({
  region,
  focus,
  onChange,
  choosingOptions,
  onChooseOptions,
}: ItemProps<FieldDraft> & { choosingOptions: boolean; onChooseOptions: () => void }) {
  return (
    <>
      <label className="stacked">
        項目の名前
        <input
          autoFocus={focus}
          autoComplete="off"
          placeholder="例: 利用者名"
          value={region.label}
          onChange={(event) => onChange({ label: event.target.value })}
        />
      </label>
      <label className="stacked">
        書かれる内容
        <select value={region.type} onChange={(event) => onChange({ type: event.target.value as DraftFieldType })}>
          {TYPES.map(({ type, label }) => <option key={type} value={type}>{label}</option>)}
        </select>
      </label>

      {region.type === "number" && (
        <div className="inline-fields">
          <label className="stacked">
            単位
            <input autoComplete="off" placeholder="例: ℃" value={region.unit} onChange={(event) => onChange({ unit: event.target.value })} />
          </label>
          <label className="stacked">
            小数
            <select value={region.decimals} onChange={(event) => onChange({ decimals: Number(event.target.value) })}>
              <option value={0}>なし</option>
              <option value={1}>1桁</option>
              <option value={2}>2桁</option>
            </select>
          </label>
          <label className="stacked">
            下限
            <input inputMode="decimal" autoComplete="off" value={region.min} onChange={(event) => onChange({ min: event.target.value })} />
          </label>
          <label className="stacked">
            上限
            <input inputMode="decimal" autoComplete="off" value={region.max} onChange={(event) => onChange({ max: event.target.value })} />
          </label>
          <p className="muted">下限・上限を外れた値は「要確認」になります。決まっていなければ空けておけます。</p>
        </div>
      )}

      {(region.type === "check" || region.type === "code") && (
        <label className="stacked">
          選択肢（1行に1つ）
          <textarea
            rows={4}
            placeholder={region.type === "code" ? "a. いつもどおり\nb. 疲れやすい" : "実施\n未実施"}
            value={region.options}
            onChange={(event) => onChange({ options: event.target.value })}
          />
        </label>
      )}
      {region.type === "code" && (
        <div className="options-area">
          <button type="button" className="button" aria-pressed={choosingOptions} onClick={onChooseOptions}>
            {choosingOptions ? "見本の上で一覧を囲んでください" : region.optionsRect ? "選択肢の一覧を囲み直す" : "選択肢の一覧も囲む"}
          </button>
          <p className="muted">一覧が記入欄と離れた場所に印刷されているときに囲みます。</p>
        </div>
      )}

      <details>
        <summary>JSONでの名前</summary>
        <input
          aria-label="JSONでの名前"
          autoComplete="off"
          spellCheck={false}
          value={region.id}
          onChange={(event) => onChange({ id: event.target.value.trim() })}
        />
      </details>
    </>
  );
}
