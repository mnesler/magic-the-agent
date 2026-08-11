import type { ReactNode } from "react";

// Used both as a react-markdown `strong` override (chat bubbles rely on the
// system prompt's "card names in **bold**" rule) and directly wherever a
// card name renders (deck panel, diff view, commander block). Every call
// site now supplies the image it already has server-side -- no lookup of
// its own, since the real card catalog is Postgres-backed and can't be
// queried synchronously from a client render.
export function CardNameSpan({
  children,
  imageUrl,
}: {
  children?: ReactNode;
  imageUrl?: string;
}) {
  if (!imageUrl) {
    return <strong>{children}</strong>;
  }

  return (
    <strong className="card-hover" tabIndex={0}>
      {children}
      <img src={imageUrl} alt="" loading="lazy" />
    </strong>
  );
}
