import { chooseImageView, setUpImageText, type ImageViews } from "@/lib/image-text-switch.ts";
import { READER_FONTS } from "@/lib/reader-prefs.ts";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";

type Highlighter = typeof import("highlight.js/lib/common").default;
let highlighter: Promise<Highlighter> | null = null;

/** highlight.js (~100 kB) loads on first use, in its own chunk. */
function loadHighlighter(): Promise<Highlighter> {
  highlighter ??= import("highlight.js/lib/common").then((m) => m.default);
  // Let a failed chunk load be retried on the next article.
  highlighter.catch(() => {
    highlighter = null;
  });
  return highlighter;
}

export const ReaderBody = memo(function ReaderBody({
  html,
  fontSizeRem,
  fontId,
  onSelectEnd,
  onClick,
  onKeyDown,
  bodyRef,
}: {
  html: string;
  fontSizeRem: number;
  fontId: string;
  onSelectEnd: () => void;
  onClick: (event: MouseEvent<HTMLDivElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  bodyRef: RefObject<HTMLDivElement | null>;
}) {
  const imageViews = useRef<ImageViews>(new Map());
  // After every render: React may write the HTML again, dropping the switches.
  useLayoutEffect(() => {
    if (bodyRef.current) setUpImageText(bodyRef.current, imageViews.current);
  });
  useEffect(() => {
    const root = bodyRef.current;
    if (!root) return;
    // Only plain-text blocks: highlighting rewrites innerHTML, so skip any with markup
    // (e.g. reader highlights) to keep them intact.
    const blocks = [...root.querySelectorAll<HTMLElement>("pre > code")].filter(
      (code) => !code.dataset.highlighted && !code.querySelector("mark"),
    );
    // Most articles have no code: don't download the highlighter for them.
    if (!blocks.length) return;
    let cancelled = false;
    void loadHighlighter()
      .then((hljs) => {
        if (cancelled) return;
        for (const code of blocks) {
          if (!code.isConnected || code.dataset.highlighted || code.querySelector("mark")) continue;
          if (code.children.length) {
            // Source-site highlighter spans / <br>s: flatten to plain text first.
            for (const br of code.querySelectorAll("br")) br.replaceWith("\n");
            const text = code.textContent;
            code.textContent = text;
          }
          hljs.highlightElement(code);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [html, bodyRef]);
  const family = READER_FONTS.find((f) => f.id === fontId)?.family;
  return (
    <div
      ref={bodyRef}
      className="reader-body mt-8"
      data-font={fontId}
      style={
        { "--reader-font-size": `${fontSizeRem}rem`, "--reader-font": family } as CSSProperties
      }
      onMouseUp={onSelectEnd}
      onTouchEnd={onSelectEnd}
      onClick={(event) => {
        if (!chooseImageView(event.target as Element, imageViews.current)) onClick(event);
      }}
      onKeyDown={onKeyDown}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
