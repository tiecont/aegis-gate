"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { OverviewResponse } from "../../lib/control-api.mjs";
import type { ConsoleServerState } from "../../lib/console-server";
import { bffGet } from "./console-client";

interface ConsoleContextValue {
  configured: boolean;
  authenticated: boolean;
  overview: OverviewResponse | null;
  activeProjectId: string | null;
  errorCode: string | null;
  isRefreshing: boolean;
  selectProject: (projectId: string) => Promise<void>;
  refreshOverview: () => Promise<void>;
}

const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function ConsoleProvider({
  initialState,
  children,
}: {
  initialState: ConsoleServerState;
  children: ReactNode;
}) {
  const [overview, setOverview] = useState<OverviewResponse | null>(
    initialState.overview,
  );
  const [authenticated, setAuthenticated] = useState<boolean>(
    initialState.authenticated,
  );
  const [errorCode, setErrorCode] = useState<string | null>(
    initialState.errorCode,
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    initialState.overview?.activeProjectId ?? null,
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadForProject = useCallback(
    async (projectId?: string | null) => {
      if (!initialState.configured) return;
      setIsRefreshing(true);
      try {
        const query = projectId
          ? `?project=${encodeURIComponent(projectId)}`
          : "";
        const nextOverview = await bffGet<OverviewResponse>(
          `/api/console/overview${query}`,
        );
        setOverview(nextOverview);
        setAuthenticated(true);
        setErrorCode(null);
        setActiveProjectId(nextOverview.activeProjectId);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to refresh overview";
        if (message.toLowerCase().includes("authentication")) {
          setAuthenticated(false);
        }
        setErrorCode("refresh_failed");
      } finally {
        setIsRefreshing(false);
      }
    },
    [initialState.configured],
  );

  const selectProject = useCallback(
    async (projectId: string) => {
      setActiveProjectId(projectId);
      await loadForProject(projectId);
    },
    [loadForProject],
  );

  const refreshOverview = useCallback(async () => {
    await loadForProject(activeProjectId);
  }, [activeProjectId, loadForProject]);

  const value = useMemo<ConsoleContextValue>(
    () => ({
      configured: initialState.configured,
      authenticated,
      overview,
      activeProjectId,
      errorCode,
      isRefreshing,
      selectProject,
      refreshOverview,
    }),
    [
      initialState.configured,
      authenticated,
      overview,
      activeProjectId,
      errorCode,
      isRefreshing,
      selectProject,
      refreshOverview,
    ],
  );

  return (
    <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>
  );
}

export function useConsole(): ConsoleContextValue {
  const ctx = useContext(ConsoleContext);
  if (!ctx) {
    throw new Error("useConsole must be used inside ConsoleProvider");
  }
  return ctx;
}
