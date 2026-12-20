"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const PREVIEW_WIDTH = 200;
const PREVIEW_ASPECT = 1.4; // MTG card ratio (~2.5:3.5) -- height while the image loads
const VIEWPORT_MARGIN = 8; // never touch the very edge of the screen
const GAP = 6; // space between the trigger text and the preview

// Used both as a react-markdown `strong` override (chat bubbles rely on the
// system prompt's "card names in **bold**" rule) and directly wherever a
// card name renders (deck panel, diff view, commander block). Every call
// site now supplies the image it already has server-side -- no lookup of
// its own, since the real card catalog is Postgres-backed and can't be
// queried synchronously from a client render.
//
// The preview renders through a portal into document.body as position:fixed,
// not a plain CSS-only absolute child -- an absolutely positioned
// descendant is clipped to the nearest ancestor with overflow:auto/hidden
// (the deck panel's own scroll container, `deck-panel.tsx`'s overflowY:
// "auto"), which is exactly why the commander card and the first few list
// rows near the top of that panel used to render the preview partly or
// fully off-screen: there was no viewport room above them for a
// bottom-anchored image, and the scroll container clipped it besides.
// Position is computed from the trigger's own bounding rect on hover/focus
// and clamped to the viewport on every axis, so the preview is always
// fully visible regardless of where the trigger sits.
export function CardNameSpan({
  children,
  imageUrl,
}: {
  children?: ReactNode;
  imageUrl?: string;
}) {
  const triggerRef = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // WCAG 1.4.13 (Content on Hover or Focus): allow dismissing the floating
  // card preview with Escape without moving pointer/focus, and hide it if
  // the user scrolls or resizes so the portal never floats detached.
  useEffect(() => {
    if (!pos) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPos(null);
    };
    const onDismiss = () => setPos(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [pos]);

  if (!imageUrl) {
    return <strong>{children}</strong>;
  }

  const show = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const previewHeight = PREVIEW_WIDTH * PREVIEW_ASPECT;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    const opensUpward = spaceAbove >= previewHeight + GAP || spaceAbove >= rect.bottom;

    const top = opensUpward
      ? Math.max(VIEWPORT_MARGIN, rect.top - previewHeight - GAP)
      : Math.min(window.innerHeight - previewHeight - VIEWPORT_MARGIN, rect.bottom + GAP);

    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left),
      window.innerWidth - PREVIEW_WIDTH - VIEWPORT_MARGIN,
    );

    setPos({ top, left });
  };

  const hide = () => setPos(null);

  return (
    <strong
      ref={triggerRef as React.RefObject<HTMLElement>}
      className="card-hover"
      tabIndex={0}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {pos &&
        createPortal(
          <img
            src={imageUrl}
            alt=""
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: PREVIEW_WIDTH,
              borderRadius: 8,
              border: "1px solid var(--border)",
              boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)",
              zIndex: 1000,
              pointerEvents: "none",
            }}
          />,
          document.body,
        )}
    </strong>
  );
}
