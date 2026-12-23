import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

type Box = { top: number; height: number };

type Drag = {
  id: string;
  pointerId: number;
  /** The list as it was when the row was picked up; what the reader is looking at. */
  order: string[];
  boxes: Box[];
  from: number;
  to: number;
  startY: number;
  clientY: number;
  dy: number;
};

/** Distance from the screen's edges where dragging scrolls the page, clear of the bars there. */
const EDGE_TOP = 96;
const EDGE_BOTTOM = 150;
const MAX_SCROLL = 14;

/** Where a row dragged by `dy` would land: past every row whose middle its leading edge crossed. */
export function dropIndex(boxes: readonly Box[], from: number, dy: number): number {
  const own = boxes[from]!;
  const top = own.top + dy;
  const bottom = top + own.height;
  let to = from;
  boxes.forEach((box, i) => {
    const middle = box.top + box.height / 2;
    if (i > from && bottom > middle) to += 1;
    if (i < from && top < middle) to -= 1;
  });
  return to;
}

/**
 * Drag to reorder a vertical list with mouse, touch or pen, from a handle.
 * Only the handle takes the touch (`touch-action: none`), so the page scrolls
 * as usual everywhere else. Escape, or the system taking the pointer, cancels.
 */
export function useDragOrder({
  listRef,
  order,
  onDrop,
  onCancel,
}: {
  listRef: RefObject<HTMLElement | null>;
  order: string[];
  /** Let go over another place. `shown` is the order the reader was dragging in. */
  onDrop: (id: string, index: number, shown: string[]) => void;
  onCancel: () => void;
}) {
  const ref = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const show = useCallback((next: Drag | null) => {
    ref.current = next;
    setDrag(next);
  }, []);

  const follow = useCallback(
    (clientY: number) => {
      const now = ref.current;
      if (!now) return;
      const dy = clientY + window.scrollY - now.startY;
      show({ ...now, clientY, dy, to: dropIndex(now.boxes, now.from, dy) });
    },
    [show],
  );

  const active = drag !== null;
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const scroll = () => {
      const now = ref.current;
      if (now) {
        const above = EDGE_TOP - now.clientY;
        const below = now.clientY - (window.innerHeight - EDGE_BOTTOM);
        const by = above > 0 ? -above : below > 0 ? below : 0;
        if (by !== 0) {
          const before = window.scrollY;
          window.scrollBy(0, Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, by / 5)));
          if (window.scrollY !== before) follow(now.clientY);
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      show(null);
      cancel.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
    };
  }, [active, follow, show]);

  const mine = (e: ReactPointerEvent) => ref.current?.pointerId === e.pointerId;

  return {
    dragging: drag?.id ?? null,
    /** How far to draw a row from its place, or null outside a drag. */
    shiftOf(id: string): number | null {
      if (!drag) return null;
      const at = drag.order.indexOf(id);
      if (at === -1) return null;
      if (at === drag.from) return drag.dy;
      const next = drag.boxes[drag.from + 1];
      const own = drag.boxes[drag.from]!;
      const before = drag.boxes[drag.from - 1];
      const gap = next
        ? next.top - own.top - own.height
        : before
          ? own.top - before.top - before.height
          : 0;
      const room = own.height + gap;
      if (at > drag.from && at <= drag.to) return -room;
      if (at < drag.from && at >= drag.to) return room;
      return 0;
    },
    handleProps: (id: string) => ({
      onPointerDown(e: ReactPointerEvent<HTMLElement>) {
        if (ref.current || !e.isPrimary || e.button !== 0) return;
        const rows = [...(listRef.current?.children ?? [])];
        const from = order.indexOf(id);
        if (from === -1 || rows.length !== order.length) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        show({
          id,
          pointerId: e.pointerId,
          order,
          boxes: rows.map((row) => {
            const box = row.getBoundingClientRect();
            return { top: box.top + window.scrollY, height: box.height };
          }),
          from,
          to: from,
          startY: e.clientY + window.scrollY,
          clientY: e.clientY,
          dy: 0,
        });
      },
      onPointerMove(e: ReactPointerEvent) {
        if (mine(e)) follow(e.clientY);
      },
      onPointerUp(e: ReactPointerEvent) {
        if (!mine(e)) return;
        follow(e.clientY);
        const done = ref.current!;
        show(null);
        if (done.to !== done.from) onDrop(done.id, done.to, done.order);
      },
      onPointerCancel(e: ReactPointerEvent) {
        if (!mine(e)) return;
        show(null);
        onCancel();
      },
      /** The row left the list (taken out in another tab) with the pointer still down. */
      onLostPointerCapture(e: ReactPointerEvent) {
        if (mine(e)) show(null);
      },
    }),
  };
}
