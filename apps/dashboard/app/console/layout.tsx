import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ConsoleProvider } from "../../components/console/ConsoleContext";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { loadConsoleServerState } from "../../lib/console-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "AegisGate · Operator Console",
  description:
    "Authenticated AegisGate tenant control plane and signed configuration release console.",
  robots: { index: false, follow: false },
};

export default async function ConsoleLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const initialState = await loadConsoleServerState();
  return (
    <ConsoleProvider initialState={initialState}>
      <ConsoleShell>{children}</ConsoleShell>
    </ConsoleProvider>
  );
}
