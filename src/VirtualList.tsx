import { Fragment, useLayoutEffect, useMemo, useRef, useState, type Key, type ReactNode } from "react";
import { flushSync } from "react-dom";
import "./virtual-list.css";

type Props<T> = {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactNode;
  getKey?: (item: T) => Key;
  estimatedHeight?: number | ((item: T) => number);
};
type Slice = { start: number; end: number };
const byId = (row: { id: Key }) => row.id;

// Offsets are relative to this group, not to the page or the sticky chart header.
export function rowOffsets<T>(items: readonly T[], keys: Key[], estimate: NonNullable<Props<T>["estimatedHeight"]>,
  measured: ReadonlyMap<Key, number>) {
  const offsets = new Float64Array(items.length + 1);
  for (let i = 0; i < items.length; i++) {
    const height = measured.get(keys[i]) ?? (typeof estimate === "function" ? estimate(items[i]) : estimate);
    offsets[i + 1] = offsets[i] + (Number.isFinite(height) && height > 0 ? height : 71);
  }
  return offsets;
}

function rowAt(offsets: Float64Array, y: number) {
  let low = 0, high = offsets.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] <= y) low = mid;
    else high = mid;
  }
  return low;
}

export function visibleRows(offsets: Float64Array, top: number, height: number): Slice {
  if (offsets.length <= 1 || height <= 0) return { start: 0, end: 0 };
  const pad = Math.max(220, Math.min(520, height * 0.55));
  // Keep a tab stop even for groups just above/below the viewport.
  return { start: rowAt(offsets, top - pad), end: rowAt(offsets, top + height + pad) + 1 };
}

// Focus can be far from the visible rows after dragging the scrollbar. Keep its
// neighbours for Tab/Shift+Tab without mounting the entire intervening gap.
export function rowSlices(count: number, visible: Slice, focus: number, drag: number) {
  const spans = [{ start: Math.min(visible.start, count), end: Math.min(visible.end, count) }];
  if (focus >= 0 && focus < count) spans.push({ start: Math.max(0, focus - 1), end: Math.min(count, focus + 2) });
  if (drag >= 0 && drag < count) spans.push({ start: drag, end: drag + 1 });
  const merged: Slice[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.end <= span.start) continue;
    const last = merged[merged.length - 1];
    if (last && last.end >= span.start) last.end = Math.max(last.end, span.end);
    else merged.push(span);
  }
  return merged;
}

export function VirtualList<T extends { id: Key }>(props: Props<T>) {
  const { items, renderItem, getKey = byId } = props;
  if (items.length <= 24) return items.map((item, index) =>
    <Fragment key={getKey(item)}>{renderItem(item, index)}</Fragment>);
  return <WindowedRows {...props} />;
}

function WindowedRows<T extends { id: Key }>({ items, renderItem, getKey = byId, estimatedHeight = 71 }: Props<T>) {
  const host = useRef<HTMLDivElement>(null);
  const keys = useMemo(() => items.map(getKey), [items, getKey]);
  const [measured, setMeasured] = useState(() => new Map<Key, number>());
  const offsets = useMemo(() => rowOffsets(items, keys, estimatedHeight, measured),
    [items, keys, estimatedHeight, measured]);
  const [visible, setVisible] = useState<Slice>({ start: 0, end: 12 });
  const [focus, setFocus] = useState<Key | null>(null);
  const [drag, setDrag] = useState<Key | null>(null);
  const update = useRef<(scrolling: boolean) => void>(() => {});
  const lastTop = useRef(0);

  useLayoutEffect(() => {
    const list = host.current!;
    const root = list.closest<HTMLElement>(".taskpage.scroll, .summary, .gantt .chart, .scroll");
    if (!root) return;
    function scroll() {
      if (root!.scrollTop !== lastTop.current) update.current(true);
    }
    const resize = new ResizeObserver(() => update.current(false));
    resize.observe(root);
    // The composer and preceding groups can change the list origin without
    // changing the size of either this group or the scroll container.
    for (let node: Element | null = list; node && node !== root; node = node.parentElement) {
      for (let sibling: Element | null = node; sibling; sibling = sibling.previousElementSibling)
        resize.observe(sibling);
    }
    root.addEventListener("scroll", scroll, { passive: true });
    return () => {
      resize.disconnect();
      root.removeEventListener("scroll", scroll);
    };
  }, []);

  useLayoutEffect(() => {
    // Do not keep a history of deleted tasks or previous searches.
    setMeasured(prev => {
      if (!prev.size) return prev;
      const keep = new Set(keys);
      const stale = [...prev.keys()].filter(key => !keep.has(key));
      if (!stale.length) return prev;
      const next = new Map(prev);
      for (const key of stale) next.delete(key);
      return next;
    });
  }, [keys]);

  useLayoutEffect(() => {
    const list = host.current!;
    const root = list.closest<HTMLElement>(".taskpage.scroll, .summary, .gantt .chart, .scroll");
    if (!root) return;
    update.current = scrolling => {
      lastTop.current = root.scrollTop;
      const box = root.getBoundingClientRect();
      const scale = root.offsetHeight && Math.abs(box.height - root.offsetHeight) > 1
        ? box.height / root.offsetHeight : 1;
      const top = (box.top - list.getBoundingClientRect().top) / scale + root.clientTop;
      const height = list.clientWidth ? root.clientHeight : 0;
      if (!scrolling && height) {
        let next: Map<Key, number> | undefined;
        let delta = 0;
        const anchor = rowAt(offsets, top);
        for (const row of list.querySelectorAll<HTMLElement>("[data-virtual-row]")) {
          const index = Number(row.dataset.virtualRow);
          const actual = row.getBoundingClientRect().height / scale;
          const diff = actual - (offsets[index + 1] - offsets[index]);
          if (!actual || Math.abs(diff) < 0.1) continue;
          (next ??= new Map(measured)).set(keys[index], actual);
          if (index < anchor && top < offsets[items.length]) delta += diff;
        }
        if (next) {
          // Newly mounted, wrapping titles above the viewport must not push
          // the user's current row down when scrolling backwards.
          if (delta) root.scrollTop += delta;
          setMeasured(next);
        }
      }
      const next = visibleRows(offsets, top, height);
      if (next.start === visible.start && next.end === visible.end) return;
      if (scrolling && (next.start >= visible.end || next.end <= visible.start))
        flushSync(() => setVisible(next)); // native scrollbar jump, no shared rows
      else setVisible(next);
    };
    update.current(false);
  }, [items, keys, measured, offsets, visible, focus, drag]);

  const ranges = rowSlices(items.length, visible, focus === null ? -1 : keys.indexOf(focus),
    drag === null ? -1 : keys.indexOf(drag));
  const children: ReactNode[] = [];
  let cursor = 0;
  function spacer(until: number) {
    if (until > cursor)
      children.push(<div key={"space:" + cursor} aria-hidden style={{ height: offsets[until] - offsets[cursor] }} />);
  }
  for (const range of ranges) {
    spacer(range.start);
    for (let i = range.start; i < range.end; i++) {
      children.push(
        <div key={"row:" + keys[i]} data-virtual-row={i} role="listitem"
          aria-posinset={i + 1} aria-setsize={items.length}
          onFocusCapture={() => setFocus(keys[i])}
          onDragStartCapture={() => setDrag(keys[i])}>
          {renderItem(items[i], i)}
        </div>,
      );
    }
    cursor = range.end;
  }
  spacer(items.length);
  return (
    <div className="virtual-list" role="list" ref={host}
      onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocus(null); }}
      onDragEndCapture={() => setDrag(null)}>
      {children}
    </div>
  );
}
