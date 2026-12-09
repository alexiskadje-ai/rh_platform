import Image from "next/image";
import { COMPANY_NAME } from "@/lib/company";
import { cn } from "@/lib/utils";

const MARK = "/brand/pes-mark.png";
const WORDMARK = "/brand/pes-rh-wordmark.jpg";

const SIZE = {
  sm: { box: "size-9", px: 36, wordmark: "h-10 w-auto", wordW: 76, wordH: 40 },
  md: { box: "size-11", px: 44, wordmark: "h-[3.35rem] w-auto", wordW: 126, wordH: 67 },
  lg: { box: "size-14", px: 56, wordmark: "h-20 w-auto", wordW: 152, wordH: 80 },
} as const;

export function BrandMark({
  size = "md",
  className,
  priority = false,
}: {
  size?: keyof typeof SIZE;
  className?: string;
  priority?: boolean;
}) {
  const dim = SIZE[size].px;
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-2xl shadow-[0_8px_24px_rgba(4,41,99,0.18)] ring-1 ring-primary/10",
        SIZE[size].box,
        className,
      )}
    >
      <Image
        src={MARK}
        alt=""
        width={dim}
        height={dim}
        className="size-full object-cover"
        priority={priority}
      />
    </span>
  );
}

export function BrandLogo({
  size = "md",
  className,
  priority = false,
  markOnly = false,
}: {
  variant?: "color" | "white";
  size?: keyof typeof SIZE;
  className?: string;
  priority?: boolean;
  markOnly?: boolean;
}) {
  const scale = SIZE[size];

  if (markOnly) {
    return (
      <span className={cn("inline-flex items-center", className)}>
        <BrandMark size={size} priority={priority} />
        <span className="sr-only">{COMPANY_NAME}</span>
      </span>
    );
  }

  return (
    <span className={cn("inline-flex items-center", className)}>
      <Image
        src={WORDMARK}
        alt={COMPANY_NAME}
        width={scale.wordW}
        height={scale.wordH}
        priority={priority}
        className={cn("rounded-md object-contain object-left", scale.wordmark)}
      />
    </span>
  );
}
