"use client";

import { useEffect } from "react";
import { useAppStore } from "@/store/app-store";
import { Header } from "@/components/fish/Header";
import { BottomNav } from "@/components/fish/BottomNav";
import { SettingsSheet } from "@/components/fish/SettingsSheet";
import { HomeTab } from "@/components/tabs/HomeTab";
import { ForecastTab } from "@/components/tabs/ForecastTab";
import { AdjustTab } from "@/components/tabs/AdjustTab";
import { DiaryTab } from "@/components/tabs/DiaryTab";
import { AnalyticsTab } from "@/components/tabs/AnalyticsTab";
import { ArchiveTab } from "@/components/tabs/ArchiveTab";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isReadOnlyMode } from "@/lib/demo-mode";

export default function Home() {
  const { activeTab } = useAppStore();
  const qc = useQueryClient();

  // Ensure DB seeded with default FishConfig rows on first load
  const seedQ = useQuery({
    queryKey: ["seed-default"],
    queryFn: () => api.seed(),
    staleTime: Infinity,
    retry: 1,
  });

  // One-time legacy-data migration: claims all Spot/Catch/Session rows
  // still tagged with userId="default" (from before per-user isolation
  // was added). Idempotent — after the first call returns nonzero,
  // subsequent calls are no-ops. Runs once per QueryClient lifetime.
  // After a successful claim, invalidate the affected queries so the UI
  // re-fetches and shows the freshly-claimed data instead of empty lists.
  const migrateQ = useQuery({
    queryKey: ["migrate-default"],
    queryFn: () => api.migrate(),
    staleTime: Infinity,
    retry: 1,
  });

  useEffect(() => {
    const claimed = migrateQ.data?.claimed;
    if (!claimed) return;
    const total = claimed.spots + claimed.catches + claimed.sessions;
    if (total === 0) return;
    // Refetch everything that depends on user-scoped data so the UI
    // immediately reflects the claimed legacy rows.
    qc.invalidateQueries({ queryKey: ["spots"] });
    qc.invalidateQueries({ queryKey: ["catches"] });
    qc.invalidateQueries({ queryKey: ["sessions"] });
    qc.invalidateQueries({ queryKey: ["analytics"] });
    qc.invalidateQueries({ queryKey: ["forecast"] });
  }, [migrateQ.data, qc]);

  // Cleanup: on unmount nothing special needed.
  useEffect(() => {
    // Set viewport meta dynamically if needed (already in layout.tsx)
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 w-full max-w-2xl mx-auto px-3 py-4 pb-4">
        {activeTab === "home" && <HomeTab />}
        {activeTab === "forecast" && <ForecastTab />}
        {/* В демо-режиме вкладка «Корректировка» скрыта из BottomNav,
            но если activeTab === "adjust" (через прямой setState) —
            показываем HomeTab как fallback. */}
        {activeTab === "adjust" && !isReadOnlyMode() && <AdjustTab />}
        {activeTab === "adjust" && isReadOnlyMode() && <HomeTab />}
        {activeTab === "diary" && <DiaryTab />}
        {activeTab === "analytics" && <AnalyticsTab />}
        {activeTab === "archive" && <ArchiveTab />}
      </main>
      <BottomNav />
      <SettingsSheet />
    </div>
  );
}
