import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { VirtualList, rowOffsets, rowSlices, visibleRows } from "../VirtualList";

const tasks = Array.from({ length: 2500 }, (_, id) => ({ id, title: "Task " + id }));
const keys = tasks.map(row => row.id);

describe("virtual list layout", () => {
  it("applies measured heights to the right tasks after sorting and filtering", () => {
    const measured = new Map([[0, 104.25], [1, 77.5], [3, 145]]);
    const order = [3, 50, 0];
    expect([...rowOffsets(order.map(i => tasks[i]), order, 71, measured)]).toEqual([0, 145, 216, 320.25]);
  });

  it("uses the correct scaled heights for task and step rows in the chart", () => {
    const rows = Array.from({ length: 8500 }, (_, i) => ({ id: i, step: i >= 2500 }));
    const offsets = rowOffsets(rows, rows.map(r => r.id), r => (r.step ? 52 : 60) * 1.25, new Map());
    expect(offsets[2500]).toBe(187500);
    expect(offsets[8500]).toBe(187500 + 6000 * 65);
    const { start, end } = visibleRows(offsets, 187500 - 55, 720);
    expect(start).toBeLessThan(2500);
    expect(end).toBeGreaterThan(2500);
    expect(end - start).toBeLessThan(30);
  });

  it("covers the viewport at arbitrary scrollbar jumps across variable-height rows", () => {
    const offsets = rowOffsets(tasks, keys, t => t.id % 7 === 0 ? 158.5 : 71, new Map());
    const total = offsets[tasks.length];
    for (const h of [273.5, 650, 1190]) {
      for (const top of [-170, 0, 54.5, 4567, 98765, total - h, total - 1]) {
        const { start, end } = visibleRows(offsets, top, h);
        expect(offsets[start]).toBeLessThanOrEqual(Math.max(top, 0));
        expect(offsets[end]).toBeGreaterThanOrEqual(Math.min(total, top + h));
        expect(end - start).toBeLessThan(34);
      }
    }
  });

  it("keeps a Tab entry point for distant groups and omits hidden panels", () => {
    const offsets = rowOffsets(tasks, keys, 64, new Map());
    expect(visibleRows(offsets, -9000, 720)).toEqual({ start: 0, end: 1 });
    expect(visibleRows(offsets, 200000, 720)).toEqual({ start: 2499, end: 2500 });
    expect(visibleRows(offsets, 2800, 0)).toEqual({ start: 0, end: 0 });
    expect(visibleRows(new Float64Array(1), 0, 550)).toEqual({ start: 0, end: 0 });
  });

  it("preserves keyboard neighbours and the drag source without filling distant gaps", () => {
    const window = { start: 310, end: 327 };
    expect(rowSlices(2500, window, 0, 2300)).toEqual([
      { start: 0, end: 2 }, window, { start: 2300, end: 2301 },
    ]);
    expect(rowSlices(2500, window, 327, 309)).toEqual([{ start: 309, end: 329 }]);
    expect(rowSlices(2500, window, 320, 320)).toEqual([window]);
    expect(rowSlices(319, window, 318, 600)).toEqual([{ start: 310, end: 319 }]);
  });
});

describe("virtual list rendering", () => {
  it("renders a bounded first window and exposes full-set positions to assistive technology", () => {
    const renderItem = vi.fn((row: typeof tasks[number], index: number) =>
      createElement("button", null, index + ": " + row.title));
    const html = renderToStaticMarkup(createElement(VirtualList<typeof tasks[number]>, {
      items: tasks, renderItem, estimatedHeight: 71,
    }));
    expect(renderItem.mock.calls.length).toBeLessThan(25);
    expect(html).toContain("aria-setsize=\"2500\"");
    expect(html).toContain("aria-posinset=\"1\"");
    expect(html).toContain("0: Task 0");
    expect(html).not.toContain("Task 2499");
    expect(html).toContain("height:" + (2500 - renderItem.mock.calls.length) * 71 + "px");
  });

  it("leaves short lists in the normal document flow and passes stable original indexes", () => {
    const html = renderToStaticMarkup(createElement(VirtualList<typeof tasks[number]>, {
      items: [tasks[3], tasks[1]],
      renderItem: (row, index) => createElement("button", null, index + ": " + row.title),
    }));
    expect(html).toBe("<button>0: Task 3</button><button>1: Task 1</button>");
  });
});
