import type { HTMLAttributes } from "react";

export type Tone = "neutral" | "error" | "success" | "warning";

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  tone?: Tone;
  size?: "sm" | "md";
}

/** Status/feedback banner. Errors announce assertively (role="alert"),
 *  everything else politely (role="status"), unless a role is passed. */
export function Alert({ tone = "neutral", size = "md", className, role, ...rest }: AlertProps) {
  return (
    <div
      role={role ?? (tone === "error" ? "alert" : "status")}
      className={className ? `alert ${className}` : "alert"}
      data-tone={tone}
      data-size={size === "md" ? undefined : size}
      {...rest}
    />
  );
}

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
}

export function Badge({ tone = "neutral", className, ...rest }: BadgeProps) {
  return <span className={className ? `badge ${className}` : "badge"} data-tone={tone} {...rest} />;
}
