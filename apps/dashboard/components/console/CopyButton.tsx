"use client";

import { useEffect, useState } from "react";

export function CopyButton({
  value,
  label = "Copy",
  ariaLabel,
  compact = true,
}: {
  value: string;
  label?: string;
  ariaLabel?: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    if (
      !value ||
      typeof navigator === "undefined" ||
      !navigator.clipboard?.writeText
    ) {
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard write may be blocked in non-secure contexts
    }
  }

  return (
    <button
      type="button"
      className={compact ? "copy-btn copy-btn-compact" : "copy-btn"}
      onClick={() => void handleCopy()}
      aria-label={ariaLabel ?? `${label} ${value}`}
      title={copied ? "Copied to clipboard" : `Copy ${value}`}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        {copied ? (
          <path
            d="M3 8.5L6.5 12L13 4.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <>
            <rect
              x="5"
              y="5"
              width="8"
              height="8"
              rx="1.5"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M3 10.5V3.5C3 2.95 3.45 2.5 4 2.5H10.5"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}
