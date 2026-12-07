"use client";

import { cn } from "@/lib/utils";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "ai";
  size?: "xs" | "sm" | "md";
  block?: boolean;
}

const VARIANTS: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "bg-lime text-[#0a1206] font-semibold hover:brightness-105 active:brightness-95 shadow-[0_0_0_1px_rgba(182,242,74,0.35),0_6px_18px_-8px_rgba(182,242,74,0.7)]",
  secondary:
    "bg-white/[0.05] text-ink ring-1 ring-inset ring-line-strong hover:bg-white/[0.08] hover:ring-white/20",
  ghost: "text-muted hover:bg-white/[0.05] hover:text-ink",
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
        "grid place-items-center rounded-lg text-muted transition-colors ring-1 ring-inset ring-transparent hover:bg-white/[0.06] hover:text-ink",
        size === "sm" ? "size-7" : "size-8.5",
        active && "bg-lime/10 text-lime ring-lime/25",
        className,
      )}
      {...props}
    />
  );
}
