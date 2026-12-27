import type { NewStep } from "../api";
import { previewWeights, weightDraft } from "./stepWeights";
import { planError } from "./taskSchedule";

export type StepDraft = Omit<NewStep, "weight"> & { id: string; weight: number | null };

export function blankStep(index: number): StepDraft {
  return { id: String(index), title: "", weight: null };
}

// The last input is also an add field. Save its text even if the user clicks
// the task's Add button without first pressing Enter to start another row.
export function prepareSteps(rows: StepDraft[]) {
  const filled = rows.filter((s, i) => i !== rows.length - 1 || s.title.trim() ||
    s.weight !== null || s.planStart || s.planEnd || s.planFrom || s.planUntil);
  const steps: NewStep[] = filled.map(({ title, weight, planStart, planEnd, planFrom, planUntil }) => ({
    title: title.trim(),
    ...(weight !== null && { weight }),
    ...(planStart && { planStart, planEnd: planEnd || planStart }),
    ...(planFrom && { planFrom }),
    ...(planUntil && { planUntil }),
  }));
  let error = "";
  for (const step of steps) {
    error = !step.title || Array.from(step.title).length > 300
      ? "步骤名称需为 1–300 个字符。" : planError(step);
    if (error) break;
  }
  if (!error && filled.length) error = previewWeights(filled, weightDraft(filled)).error;
  return { filled, steps, error };
}
