"use client";

import { cn } from "@/lib/utils";

// ComponentProps (not ButtonHTMLAttributes) so callers can pass a `ref` (a plain prop in React 19).
interface ButtonProps extends React.ComponentProps<"button"> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "ai";
  size?: "xs" | "sm" | "md";
  block?: boolean;
}

const VARIANTS: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "btn-brand font-semibold hover:brightness-110 active:brightness-95",
  secondary:
    "bg-glass/[0.05] text-ink ring-1 ring-inset ring-line-strong hover:bg-glass/[0.08] hover:ring-glass/20",
  ghost: "text-muted hover:bg-glass/[0.05] hover:text-ink",
  danger: "bg-rose/12 text-rose ring-1 ring-inset ring-rose/30 hover:bg-rose/18",
  ai: "bg-violet/14 text-violet ring-1 ring-inset ring-violet/30 hover:bg-violet/20",
};

const SIZES: Record<NonNullable<ButtonProps["size"]>, string> = {
  // pointer-coarse variants lift small buttons to a 36px touch target on phones
  // without changing desktop density.
  xs: "min-h-7 px-2.5 py-1 text-[11px] rounded-md gap-1 pointer-coarse:min-h-9 pointer-coarse:px-3",
  sm: "min-h-8 px-3 py-1 text-[12px] rounded-lg gap-1.5 pointer-coarse:min-h-9 pointer-coarse:px-3.5",
  md: "h-9.5 px-4 text-[13px] rounded-lg gap-2",
};

export function Button({
  variant = "secondary",
  size = "sm",
  block,
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex select-none items-center justify-center whitespace-nowrap transition-[background-color,color,box-shadow,filter,transform] duration-150 disabled:pointer-events-none disabled:opacity-45",
        VARIANTS[variant],
        SIZES[size],
        block && "w-full",
        className,
      )}
      {...props}
    />
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  size?: "sm" | "md";
}

export function IconButton({ label, active, size = "sm", className, ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "grid place-items-center rounded-lg text-muted transition-colors ring-1 ring-inset ring-transparent hover:bg-glass/[0.06] hover:text-ink",
        size === "sm" ? "size-7" : "size-8.5",
        active && "bg-accent/10 text-accent ring-accent/25",
        className,
      )}
      {...props}
    />
  );
}
