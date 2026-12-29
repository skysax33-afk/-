"use client";

import type { AiUsage } from "@/reader/types";

/** AIの呼び出し1回の記録。photoUrl は、どの写真の分かを区別するための値 */
export interface UsageEntry {
  photoUrl: string;
  step: "見分け" | "読み取り";
  usage: AiUsage;
}

const PLAN_NAMES = { five_hour: "5時間の枠", seven_day: "1週間の枠" };

/** いまの写真と、画面を開いてからの合計のトークン使用量。押すと内訳が開く。 */
export function UsageBar({ entries, photoUrl }: { entries: UsageEntry[]; photoUrl: string | null }) {
  if (entries.length === 0) return null;
  const current = entries.filter((entry) => entry.photoUrl === photoUrl);
  const plan = entries.findLast((entry) => entry.usage.plan?.length)?.usage.plan ?? [];
  const rows = [
    ...(["見分け", "読み取り"] as const).map((step) => ({ name: `この写真の${step}`, entries: current.filter((entry) => entry.step === step) })),
    { name: "画面を開いてからの合計", entries },
  ].filter((row) => row.entries.length > 0);
  return (
    <details className="usage-bar" data-testid="usage">
      <summary>
        トークン使用量　
        {current.length > 0 && <>この写真 <strong>{format(sum(current).total)}</strong>　</>}
        合計 <strong>{format(sum(entries).total)}</strong>
      </summary>
      <table>
        <thead>
          <tr><th /><th scope="col">回数</th><th scope="col">入力</th><th scope="col">出力</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              <td>{row.entries.length}</td>
              <td>{format(sum(row.entries).input)}</td>
              <td>{format(sum(row.entries).output)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {plan.length > 0 && (
        <p>
          アカウントの使用枠（ほかの作業で使った分も含む）:{" "}
          {plan.map((window) => `${PLAN_NAMES[window.name]} ${Math.round(window.used * 100)}%（${formatTime(window.resetsAt)} に回復）`).join("、")}
        </p>
      )}
      <p className="muted">失敗した読み取りの分は含みません。</p>
    </details>
  );
}

function sum(entries: UsageEntry[]) {
  const input = entries.reduce((total, { usage }) => total + usage.inputTokens, 0);
  const output = entries.reduce((total, { usage }) => total + usage.outputTokens, 0);
  return { input, output, total: input + output };
}

const format = (value: number) => value.toLocaleString("ja-JP");

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
