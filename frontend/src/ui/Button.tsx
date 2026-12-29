import type { ComponentPropsWithRef } from "react";

type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: "primary" | "secondary" | "destructive";
  size?: "sm" | "md";
  loading?: boolean;
};

const variantClasses = {
  /** Tighter icon spacing and a heavier stroke so a leading icon reads as part of the label. */
  primary: "gap-1.5 has-[>svg:first-child]:pl-2 border-white bg-white text-black enabled:hover:bg-white/90 [&_svg]:text-emerald-700 [&_svg]:stroke-[2.25]",
  secondary: "gap-2 border-white/15 bg-white/5 text-gray-200 enabled:hover:bg-white/10",
  destructive: "gap-2 border-red-300/30 bg-red-500/10 text-red-200 enabled:hover:bg-red-500/20",
};

const sizeClasses = {
  sm: "min-h-7 px-2.5 py-1 text-xs",
  md: "min-h-8 px-3 py-1.5 text-xs",
};

export default function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  type = "button",
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || props["aria-busy"]}
      className={`inline-flex items-center justify-center rounded-lg border font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:opacity-50 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
        />
      )}
      {children}
    </button>
  );
}
