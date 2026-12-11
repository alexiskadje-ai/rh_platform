import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Short CSS entrance. Keeps the shared layout off the framer-motion compile path. */
export function FadeIn({
  className,
  children,
  delay = 0,
  y = 18,
  style,
  ...props
}: ComponentProps<"div"> & { delay?: number; y?: number }) {
  return (
    <div
      className={cn("pes-rise", className)}
      style={{ ...style, animationDelay: `${delay}s`, ["--pes-rise" as string]: `${y}px` }}
      {...props}
    >
      {children}
    </div>
  );
}

export function Stagger({
  className,
  children,
  delay = 0,
}: {
  className?: string;
  children: ReactNode;
  delay?: number;
}) {
  return (
    <div className={cn("pes-stagger", className)} style={{ animationDelay: `${delay}s` }}>
      {children}
    </div>
  );
}

export function StaggerItem({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("pes-rise", className)}>{children}</div>;
}
