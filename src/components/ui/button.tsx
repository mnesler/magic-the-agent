import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "quiet" | "link" | "toggle";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Stretch to fill a flex row (e.g. paired Approve/Reject). */
  block?: boolean;
}

/** Builds the attribute set for anything that should look like a button
 *  (including `<Link>`), so styles live in globals.css `.btn` only. */
export function buttonProps({
  variant = "secondary",
  size = "md",
  block = false,
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string } = {}) {
  return {
    className: className ? `btn ${className}` : "btn",
    "data-variant": variant,
    "data-size": size === "md" ? undefined : size,
    "data-block": block ? "" : undefined,
  };
}

export function Button({ variant, size, block, className, type = "button", ...rest }: ButtonProps) {
  return <button type={type} {...buttonProps({ variant, size, block, className })} {...rest} />;
}
