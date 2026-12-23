import { describe, expect, it } from "vitest";
import { draftAfterSuccessfulSave, retryLabel, shouldRefreshForDate } from "./session";

describe("draftAfterSuccessfulSave", () => {
  it("clears only the submitted title", () => {
    expect(draftAfterSuccessfulSave("买牛奶", "买牛奶")).toBe("");
  });

  it("keeps the next draft typed during save", () => {
    expect(draftAfterSuccessfulSave("下一件事", "买牛奶")).toBe("下一件事");
  });
});

describe("retryLabel", () => {
  it("does not treat refresh failure as create", () => {
    expect(retryLabel({ kind: "refresh" })).toBe("重试刷新");
    expect(retryLabel({ kind: "complete", taskId: "1" })).toBe("重试完成");
    expect(retryLabel({ kind: "create", title: "买牛奶" })).toBe("重试保存");
  });
});

describe("shouldRefreshForDate", () => {
  it("refreshes when the library date changes", () => {
    expect(shouldRefreshForDate("2027-03-15", "2027-03-16")).toBe(true);
    expect(shouldRefreshForDate("2027-03-15", "2027-03-15")).toBe(false);
  });
});
