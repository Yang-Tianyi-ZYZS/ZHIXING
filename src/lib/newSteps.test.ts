import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Composer } from "../Editor";
import { blankStep, prepareSteps } from "./newSteps";

it("offers steps in the chart constructor while preserving the selected day", () => {
  const props = { lists: [], taskRecognition: false, save: async () => true };
  const html = renderToStaticMarkup(createElement(Composer, { ...props, day: "2028-02-29", auto: true }));
  expect(html).toContain('placeholder="添加步骤"');
  expect(html).toContain('value="2028-02-29"');
  expect(html.match(/<form\b/g)).toHaveLength(1);
  expect(renderToStaticMarkup(createElement(Composer, props))).not.toContain("添加步骤");
});

it("saves the final typed step without Enter and drops only a blank add field", () => {
  const rows = [
    { ...blankStep(0), title: " 初稿 ", weight: 45, planStart: "2028-02-29" },
    { ...blankStep(2), title: "复核", planStart: "2028-03-01", planEnd: "2028-03-02",
      planFrom: "23:00", planUntil: "05:00" },
  ];
  const result = prepareSteps(rows);
  expect(result.error).toBe("");
  expect(result.steps).toEqual([
    { title: "初稿", weight: 45, planStart: "2028-02-29", planEnd: "2028-02-29" },
    { title: "复核", planStart: "2028-03-01", planEnd: "2028-03-02", planFrom: "23:00", planUntil: "05:00" },
  ]);
  expect(prepareSteps([...rows, blankStep(3)])).toEqual(result);
  expect(prepareSteps([blankStep(0)])).toEqual({ error: "", steps: [], filled: [] });
});

it("retains invalid drafts for correction, including an empty name with a schedule", () => {
  const s = { ...blankStep(0), title: "初稿" };
  expect(prepareSteps([{ ...s, title: "🎯".repeat(300) }]).error).toBe("");
  for (const rows of [
    [blankStep(0), blankStep(1)],
    [{ ...blankStep(0), planStart: "2028-03-01" }],
    [{ ...s, title: "🎯".repeat(301) }],
    [{ ...s, planStart: "2028-03-01", planFrom: "23:00", planUntil: "05:00" }],
    [{ ...s, weight: 40 }],
    [{ ...s, weight: 100 }, { ...blankStep(1), title: "复核" }],
  ]) {
    expect(prepareSteps(rows).error).toBeTruthy();
  }
});
