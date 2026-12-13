import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./styles.css";

export const metadata: Metadata = {
  title: "AegisGate · Enterprise Edge Gateway & Control Plane",
  description:
    "Zero-drop Rust edge gateway, Ed25519 signed configuration control plane, and fail-closed telemetry portal.",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
