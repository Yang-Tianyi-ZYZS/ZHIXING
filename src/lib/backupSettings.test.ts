import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BackupHistory, BackupRetention } from "../BackupSettings";
import { getBackupRetention, setBackupRetention } from "../api";

const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));

it("starts with the backup list collapsed and does not assume an active retention policy", () => {
  const history = renderToStaticMarkup(createElement(BackupHistory, {
    revision: 0, disabled: false, select: vi.fn(),
  }));
  expect(history).toContain("<summary>备份列表");
  expect(history).not.toMatch(/<details[^>]*\bopen\b/);
  expect(history).not.toContain("预览备份");
  const settings = renderToStaticMarkup(createElement(BackupRetention));
  expect(settings).toMatch(/<input[^>]*id="backup-days"[^>]*disabled/);
});

it("distinguishes an upgrade awaiting approval from explicit cleanup off and re-enabling", async () => {
  const on = { days: 14, enabled: true };
  const off = { days: 14, enabled: false };
  ipc.mockResolvedValueOnce(null).mockResolvedValueOnce(on).mockResolvedValueOnce(off)
    .mockResolvedValueOnce(off).mockResolvedValueOnce(on);
  expect(await getBackupRetention()).toBeNull();
  expect(await setBackupRetention(14, true, true)).toEqual(on);
  expect(await setBackupRetention(14, false, false)).toEqual(off);
  expect(await getBackupRetention()).toEqual(off);
  expect(await setBackupRetention(14, true, true)).toEqual(on);
  expect(ipc.mock.calls).toEqual([
    ["get_backup_retention"],
    ["set_backup_retention", { days: 14, enabled: true, confirmed: true }],
    ["set_backup_retention", { days: 14, enabled: false, confirmed: false }],
    ["get_backup_retention"],
    ["set_backup_retention", { days: 14, enabled: true, confirmed: true }],
  ]);
});
