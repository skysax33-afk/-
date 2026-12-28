"use client";

import type { FormRef } from "@/reader/definition";
import type { FormCandidate, IdentifyResult } from "@/reader/identify";
import { ScreenHeading } from "./screen-heading";

/** どの帳票かを1つに絞れなかったとき、または見分けが違っていたときに、人が選ぶ画面。 */
export function FormChooser(props: {
  identified: IdentifyResult;
  /** モックは写真を見ないので、条件の一致を表示しない */
  mock: boolean;
  /** 選んだ帳票として読み取っている途中なら、その帳票の名前 */
  readingAs: string | null;
  photoUrl: string;
  onChoose: (form: FormRef) => void;
  onAbort: () => void;
  onRestart: () => void;
}) {
  const { candidates, match } = props.identified;
  const complete = candidates.filter((candidate) => candidate.found.length > 0 && candidate.missing.length === 0);
  return (
    <section className="start">
      <ScreenHeading>どの帳票ですか</ScreenHeading>
      <p role="status">
        {props.readingAs
          ? `「${props.readingAs}」として読み取っています。1分ほどかかることがあります。`
          : reasonText(props.mock, match !== null, complete.length)}
      </p>
      {props.readingAs ? (
        <button type="button" className="button" onClick={props.onAbort}>読み取りを中止する</button>
      ) : (
        <ul className="candidates">
          {candidates.map((candidate) => (
            <li key={candidate.formId}>
              <button type="button" className="button" onClick={() => props.onChoose({ formId: candidate.formId, version: candidate.version })}>
                <strong>{candidate.title}</strong>
                {!props.mock && <Conditions candidate={candidate} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- 端末内の写真（blob URL）なので最適化の対象外 */}
      <img src={props.photoUrl} alt="読み取る帳票の写真" />
      {!props.readingAs && <button type="button" className="button" onClick={props.onRestart}>撮り直す・選び直す</button>}
    </section>
  );
}

function Conditions({ candidate }: { candidate: FormCandidate }) {
  const quote = (marks: string[]) => marks.map((mark) => `「${mark}」`).join("");
  return (
    <span className="muted">
      {candidate.found.length > 0 && <>写真にある: {quote(candidate.found)}　</>}
      {candidate.missing.length > 0 && <>見つからない: {quote(candidate.missing)}</>}
    </span>
  );
}

function reasonText(mock: boolean, wasMatched: boolean, completeCount: number): string {
  if (mock) return "モックは写真を見ないため、帳票を見分けられません。読み取る帳票を選んでください。";
  if (wasMatched) return "読み直す帳票を選んでください。";
  if (completeCount > 1) return "条件の合う帳票が2つ以上あります。読み取る帳票を選んでください。";
  return "条件がすべて合う帳票がありませんでした。題名などが写っていなければ撮り直すか、帳票を選んでください。";
}
