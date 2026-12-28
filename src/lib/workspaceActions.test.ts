import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CompletedTasks } from "../CompletedTasks";
import { createList, editList, trashCompleted, type TaskRow } from "../api";
import { themeOptions } from "../theme";

const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));

it("previews all six themes in their own light and dark palettes", () => {
  const light = themeOptions("light"), dark = themeOptions("dark");
  expect(dark).toHaveLength(6);
  expect(dark.map(t => t.id)).toEqual(light.map(t => t.id));
  for (const [i, { preview }] of dark.entries()) {
    for (const key of ["content", "primary", "sidebar", "selected"] as const) {
      expect(preview[key]).not.toBe(light[i].preview[key]);
    }
    expect(parseInt(preview.content.slice(1, 3), 16)).toBeLessThan(80);
  }
});

const item = { id: "first", listId: "project", title: "Report", completed: true,
  completedAt: "2026-12-23T08:00:00Z" } as TaskRow;

it("offers batch selection during search, but never a global clear", () => {
  const render = (searching: boolean) => renderToStaticMarkup(createElement(CompletedTasks, {
    searching, rows: [item], renderTask: () => null, move: vi.fn(),
  }));
  expect(render(false)).toContain("清除全部");
  expect(render(true)).toContain("批量选择");
  expect(render(true)).not.toContain("清除全部");
});

it("sends the exact completion and workspace in a single recoverable operation", async () => {
  ipc.mockClear();
  await trashCompleted("workspace", [item]);
  expect(ipc.mock.calls).toEqual([["trash_completed", {
    workspace: "workspace", items: [{ id: "first", listId: "project", completedAt: item.completedAt }],
  }]]);
});

it("creates a project in one call and distinguishes omitted and cleared descriptions", async () => {
  ipc.mockClear();
  await createList("Project", "#445566", true, "First\nSecond");
  await editList("p", "New", "#445566", true);
  await editList("p", "New", "#445566", true, "");
  expect(ipc.mock.calls[0]).toEqual(["create_list", {
    name: "Project", color: "#445566", project: true, description: "First\nSecond",
  }]);
  expect(ipc.mock.calls[1][1].description).toBeUndefined();
  expect(ipc.mock.calls[2][1].description).toBe("");
});
