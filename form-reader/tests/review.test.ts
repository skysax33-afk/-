import assert from "node:assert/strict";
import { test } from "node:test";
import { validateModelOutput } from "../src/reader/validate";
import { buildConfirmedRecord, initialConfirmations, unconfirmedFields } from "../src/review/review";
import { loadMockResponse } from "../src/server/form-store";
import { loadDefaultTemplate, loadExpected } from "./helpers";

const { definition } = await loadDefaultTemplate();
const { fields, warnings } = validateModelOutput(definition, await loadMockResponse(definition.formId, definition.version));
const result = {
  formId: definition.formId,
  version: definition.version,
  reader: { mode: "mock" as const, modelId: null, templateHtml: true },
  fields,
  warnings,
  usage: null,
};
const now = new Date("2026-12-01T09:00:00Z");

test("要確認が残っている間は確定できない", () => {
  const confirmations = initialConfirmations(fields);
  assert.deepEqual(unconfirmedFields(definition, confirmations).map((f) => f.id), ["blood_pressure_diastolic"]);
  assert.throws(() => buildConfirmedRecord(definition, result, confirmations, now), /blood_pressure_diastolic/);
});

test("修正すると、帳票ID・版と確認後の値（0 と空欄の区別あり）がJSONになる", async () => {
  const confirmations = { ...initialConfirmations(fields), blood_pressure_diastolic: { value: 78, by: "person" as const } };
  const record = JSON.parse(JSON.stringify(buildConfirmedRecord(definition, result, confirmations, now)));
  assert.equal(record.formId, "day-service-record");
  assert.equal(record.version, "1.0");
  assert.deepEqual(record.values, await loadExpected());
  assert.strictEqual(record.values.meal_side, 0);
  assert.strictEqual(record.values.body_temperature, null);
  assert.deepEqual(record.confirmedByPerson, ["blood_pressure_diastolic"]);
});

test("空欄と明示しても確認済みになる", () => {
  const confirmations = { ...initialConfirmations(fields), blood_pressure_diastolic: { value: null, by: "person" as const } };
  assert.deepEqual(unconfirmedFields(definition, confirmations), []);
  assert.strictEqual(buildConfirmedRecord(definition, result, confirmations, now).values.blood_pressure_diastolic, null);
});
