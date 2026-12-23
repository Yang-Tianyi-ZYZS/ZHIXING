import { expect, it, vi } from "vitest";
import { emptyTrash, setHideNotificationTitles, syncAction, type FolderPreview } from "../api";
import { connectAfterReview } from "./syncApproval";
import { setLocale, tr } from "../locale";

const ipc = vi.hoisted(() => vi.fn(async (_name: string, _args: unknown) => undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
const initial: FolderPreview = {
  library: "", path: "folder", lists: 0, tasks: 0, focus: 0, localLists: 0, localTasks: 0,
  localFocus: 2, confirmation: "review",
};

it.each([["", ""], ["", "other"], ["existing", "existing"]])(
  "requires approval for new, joined and relocated folders (%s, %s)", async (current, library) => {
    const preview = { ...initial, library };
    const status = { library: current };
    expect(connectAfterReview(preview, false, status)).toBeUndefined();
    expect(connectAfterReview(preview, true)).toBeUndefined();
    expect(connectAfterReview({ ...preview, confirmation: "" }, true, status)).toBeUndefined();
    const connection = connectAfterReview(preview, true, status);
    expect(connection).toEqual({ path: "folder", library, token: "review" });
    await syncAction("connect", { ...connection, workspaceId: "w", device: "d" });
    expect(ipc).toHaveBeenLastCalledWith("sync_action", {
      action: "connect", path: "folder", library, token: "review", workspaceId: "w", device: "d",
    });
  });

it("rejects a different library and an absent preview", () => {
  expect(connectAfterReview(initial, true, { library: "different" })).toBeUndefined();
  expect(connectAfterReview(undefined, true, { library: "" })).toBeUndefined();
});

it("passes mutually exclusive focus treatments and explicit notification privacy choices", async () => {
  for (const treatment of ["keep", "anonymous", "clear"] as const) {
    const focusOnly = treatment !== "keep";
    await emptyTrash("token", treatment, focusOnly);
    expect(ipc).toHaveBeenLastCalledWith("empty_trash", {
      token: "token", clearFocus: treatment === "clear", anonymizeFocus: treatment === "anonymous", focusOnly,
    });
  }
  await setHideNotificationTitles(true);
  expect(ipc).toHaveBeenLastCalledWith("set_hide_notification_titles", { hide: true });
});

it("localizes the privacy controls and sync warning", () => {
  try {
    for (const lang of ["en", "ja"]) {
      setLocale(lang);
      for (const key of ["管理专注记录", "清理本机遗留草稿", "在系统通知中隐藏任务标题",
        "我确认此目录仅供本人使用，同意将本机数据写入该目录，并自动应用目录中的更改和删除。"])
        expect(tr(key)).not.toBe(key);
    }
  } finally { setLocale("zh"); }
});
