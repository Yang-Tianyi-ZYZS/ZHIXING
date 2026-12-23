export type FailedOp =
  | { kind: "create"; title: string }
  | { kind: "refresh" }
  | { kind: "complete"; taskId: string }
  | { kind: "reminder" }
  | { kind: "notify" }
  | { kind: "bootstrap" };

export function draftAfterSuccessfulSave(currentDraft: string, submittedTitle: string) {
  return currentDraft.trim() === submittedTitle.trim() ? "" : currentDraft;
}

export function retryLabel(op: FailedOp | null) {
  if (!op) {
    return "重试";
  }
  switch (op.kind) {
    case "create":
      return "重试保存";
    case "refresh":
    case "bootstrap":
      return "重试刷新";
    case "complete":
      return "重试完成";
    case "reminder":
      return "重试安排提醒";
    case "notify":
      return "重试发送通知";
  }
}

export function shouldRefreshForDate(previousToday: string | null, nextToday: string) {
  return previousToday !== nextToday;
}
