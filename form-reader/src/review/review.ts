// 担当者による確認の状態と、確定結果の組み立て。
import type { FieldDefinition, FormDefinition } from "../reader/definition";
import type { FieldValue } from "../reader/field-value";
import type { FieldReading, ReaderInfo, ReadResult } from "../reader/types";

/** 確認後の値。value が null なら空欄。by は、AIの読み取りのままか、担当者が確認・修正したか。 */
export interface Confirmation {
  value: FieldValue | null;
  by: "ai" | "person";
}

/** 項目IDごとの確認結果。null は未確認（要確認のまま）。 */
export type Confirmations = Record<string, Confirmation | null>;

export interface ConfirmedRecord {
  formId: string;
  version: string;
  confirmedAt: string;
  reader: ReaderInfo;
  /** 項目IDごとの確認後の値。null は空欄 */
  values: Record<string, FieldValue | null>;
  /** 担当者が確認・修正した項目ID。ここにない項目はAIの読み取りのまま */
  confirmedByPerson: string[];
}

export function initialConfirmations(fields: FieldReading[]): Confirmations {
  return Object.fromEntries(
    fields.map((field) => [
      field.id,
      field.status === "needs_review" ? null : { value: field.value, by: "ai" as const },
    ]),
  );
}

export function unconfirmedFields(definition: FormDefinition, confirmations: Confirmations): FieldDefinition[] {
  return definition.fields.filter((field) => !confirmations[field.id]);
}

export function buildConfirmedRecord(
  definition: FormDefinition,
  result: ReadResult,
  confirmations: Confirmations,
  confirmedAt: Date,
): ConfirmedRecord {
  const entries = definition.fields.map((field) => {
    const confirmation = confirmations[field.id];
    if (!confirmation) throw new Error(`未確認の項目があります: ${field.id}`);
    return [field.id, confirmation] as const;
  });
  return {
    formId: result.formId,
    version: result.version,
    confirmedAt: confirmedAt.toISOString(),
    reader: result.reader,
    values: Object.fromEntries(entries.map(([id, confirmation]) => [id, confirmation.value])),
    confirmedByPerson: entries.filter(([, confirmation]) => confirmation.by === "person").map(([id]) => id),
  };
}
