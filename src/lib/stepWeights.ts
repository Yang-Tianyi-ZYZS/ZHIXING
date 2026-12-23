import type { StepItem, StepPatch } from "../api";

type Source = Pick<StepItem, "id" | "title" | "weight">;
export function weightDraft(steps: Source[]) {
  return steps.map(({ id, title, weight }) => ({
    id, title, before: weight, value: weight === null ? "" : String(weight),
  }));
}

export function previewWeights(steps: Source[], draft: ReturnType<typeof weightDraft>) {
  const stale = steps.length !== draft.length || draft.some(({ id, before }, i) =>
    id !== steps[i]?.id || before !== steps[i].weight);
  let assigned = 0;
  let automatic = 0;
  let invalid = false;
  const weights = draft.map(({ id, value, before }) => {
    const weight = value === "" ? null : Number(value);
    if (weight === null) automatic++;
    else if (!/^\d+$/.test(value) || weight < 1 || weight > 100) invalid = true;
    else assigned += weight;
    return { id, before, weight };
  });
  const error = stale ? "步骤或占比已变化，请重新调整。"
    : invalid ? "占比应为 1 至 100 的整数"
    : (automatic ? assigned >= 100 : assigned !== 100)
      ? "占比合计应为 100%，请为自动分配的步骤留出余量。" : "";
  // An explicitly typed value equal to the automatic share still matters:
  // it fixes that step's share when the user adds another step later.
  const dirty = weights.some(({ before, weight }) => before !== weight);
  const patch: StepPatch | undefined = dirty && !error ? { weights } : undefined;
  return { assigned, automatic, error, patch };
}
