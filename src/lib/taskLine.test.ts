import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { TaskRow } from "../api";
import { setLocale, tr } from "../locale";
import { TaskLine } from "../ui";

const noop = () => {};
const props = { open: noop, toggle: noop, star: noop, remove: noop, onContextMenu: noop };
const task = { id: "p", title: "Report", importance: 2, completed: false, inToday: false } as TaskRow;

describe("Today shortcut on a task row", () => {
  afterEach(() => setLocale("zh"));

  it.each(["zh", "en", "ja"])("keeps the star and delete actions in both states (%s)", (locale) => {
    setLocale(locale);
    for (const inToday of [false, true]) {
      const html = renderToStaticMarkup(createElement(TaskLine, {
        ...props, task: { ...task, inToday }, toggleToday: noop,
      }));
      expect(html).toContain('aria-pressed="' + inToday + '"');
      expect(html).toContain('aria-label="' + tr("加入今天") + ' Report"');
      expect(html).toContain("<span>" + tr(inToday ? "已加入" : "加入今天") + "</span>");
      expect(html).toContain('aria-label="' + tr("切换重要") + '"');
      expect(html).toContain('aria-label="' + tr("删除任务") + ' Report"');
    }
  });

  it.each(["zh", "en", "ja"])("keeps skip and membership separate on a recurring row (%s)", (locale) => {
    setLocale(locale);
    const html = renderToStaticMarkup(createElement(TaskLine, {
      ...props, task: { ...task, repeatRule: "daily", dueDate: "2026-01-01", inToday: true },
      toggleToday: noop, jumpToToday: noop,
    }));
    expect(html).toContain('aria-label="' + tr("跳转到今天") + ' Report"');
    expect(html).toContain('title="' + tr("从今天移除") + '"');
    expect(html).toContain('aria-label="' + tr("切换重要") + '"');
    expect(html).toContain('aria-label="' + tr("删除任务") + ' Report"');
  });

  it("leaves other views and their custom actions unchanged", () => {
    const plain = renderToStaticMarkup(createElement(TaskLine, { ...props, task }));
    expect(plain).not.toContain("task-today");
    expect(plain).toContain(tr("切换重要"));
    const trash = renderToStaticMarkup(createElement(TaskLine, { ...props, task, action: tr("恢复") }));
    expect(trash).toContain(tr("恢复"));
    expect(trash).not.toContain("task-today");
    expect(trash).not.toContain("task-jump");
    expect(trash).not.toContain(tr("切换重要"));
  });
});
