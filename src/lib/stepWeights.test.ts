import { describe, expect, it } from "vitest";
import { previewWeights, weightDraft } from "./stepWeights";

const steps = [
  { id: "a", title: "起草", weight: 40 },
  { id: "b", title: "复核", weight: 60 },
];

describe("step weight drafts", () => {
  it("holds both edits locally until a complete 40/60 to 50/50 change is valid", () => {
    const draft = weightDraft(steps);
    expect(previewWeights(steps, draft).patch).toBeUndefined();
    draft[0].value = "50";
    expect(previewWeights(steps, draft)).toMatchObject({ assigned: 110, patch: undefined });
    draft[1].value = "50";
    expect(previewWeights(steps, draft).patch).toEqual({ weights: [
      { id: "a", before: 40, weight: 50 }, { id: "b", before: 60, weight: 50 },
    ] });
    expect(steps.map(s => s.weight)).toEqual([40, 60]);
  });

  it("preserves explicit shares while previewing auto-assigned steps", () => {
    const extended = [...steps, { id: "c", title: "发送", weight: null }];
    const draft = weightDraft(extended);
    expect(previewWeights(extended, draft).error).toBeTruthy();
    draft[1].value = "";
    expect(previewWeights(extended, draft)).toEqual({
      assigned: 40, automatic: 2, error: "",
      patch: { weights: [
        { id: "a", before: 40, weight: 40 },
        { id: "b", before: 60, weight: null },
        { id: "c", before: null, weight: null },
      ] },
    });
    draft[0].value = "";
    expect(previewWeights(extended, draft)).toMatchObject({ assigned: 0, automatic: 3, error: "" });
  });

  it("distinguishes automatic shares from explicit shares of the same size", () => {
    const source = steps.map(s => ({ ...s, weight: null }));
    const draft = weightDraft(source);
    draft[0].value = "50";
    expect(previewWeights(source, draft).patch?.weights?.map(w => w.weight)).toEqual([50, null]);
  });

  it("rejects partial, reordered and stale drafts but allows unrelated changes", () => {
    const draft = weightDraft(steps);
    draft[0].value = draft[1].value = "50";
    for (const current of [steps.slice(1), [...steps].reverse(), steps.map(s => ({ ...s, weight: null }))]) {
      expect(previewWeights(current, draft).patch).toBeUndefined();
    }
    expect(previewWeights(steps.map(s => ({ ...s, title: s.title + " ✓" })), draft).patch).toBeDefined();
  });

  it("requires positive integer shares, exact totals and space for auto steps", () => {
    const draft = weightDraft(steps);
    for (const a of ["0", "100", "-1", "101", "1.5", "1e1", " ", "x"]) {
      draft[0].value = a;
      draft[1].value = "";
      expect(previewWeights(steps, draft).error).toBeTruthy();
      expect(previewWeights(steps, draft).patch).toBeUndefined();
    }
    draft[0].value = "30";
    draft[1].value = "60";
    expect(previewWeights(steps, draft).patch).toBeUndefined();
  });
});
