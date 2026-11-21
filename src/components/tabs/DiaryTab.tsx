"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api, type CatchDTO, type SpotDTO } from "@/lib/api";
import { useAppStore } from "@/store/app-store";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/fish/EmptyState";
import { AddCatchDialog } from "@/components/fish/AddCatchDialog";
import { Fish, Plus, Trash2, MapPin, Share2, ThermometerSun, Wind, Gauge, CloudRain } from "lucide-react";
import { format } from "date-fns";
import { ru as ruLocale } from "date-fns/locale";
import { SPECIES_COLORS, SPECIES_LABELS, ALL_SPECIES, type Species } from "@/lib/species";
import { windDirLabel, HPA_TO_MMHG } from "@/lib/forecast";
import { useToast } from "@/hooks/use-toast";
import { isReadOnlyMode } from "@/lib/demo-mode";

// Иллюстрации рыб (сгенерированы AI) — настоящие изображения, не иконка.
const FISH_IMAGES: Record<Species, string> = {
  карась: "/fish/karas.png",
  сазан: "/fish/sazan.png",
  сом: "/fish/som.png",
  щука: "/fish/shchuka.png",
  краснопёрка: "/fish/krasnopyorka.png",
};

// True if the catch's species is one of the algorithm-supported ones
// (карась/сазан/сом/щука/краснопёрка). Разнорыбица sub-types like
// "Монгольский краснопёр" are NOT in ALL_SPECIES — they're diary-only
// entries with no algorithm scoring.
function isKnownSpecies(s: string): s is Species {
  return (ALL_SPECIES as string[]).includes(s);
}

// Display label for a catch's species. For algorithm species this returns
// the human label ("Карась"). For разнорыбица entries, the stored value
// IS the label (e.g. "Монгольский краснопёр").
function speciesLabel(s: string): string {
  if (isKnownSpecies(s)) return SPECIES_LABELS[s];
  return s;
}

// Russian plural for "рыба" / "рыбы" / "рыб"
function pluralizeFish(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "рыба";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "рыбы";
  return "рыб";
}

// Daily summary text. Returns null if 1 or fewer catches (no need to summarize).
// Когда в дне несколько мест — разбиваем по местам:
//   "Смеринка: Карась ×1 (0.3 кг); Шкотовка: Краснопёрка ×20 (12.0 кг) — Итого: 23 рыбы, 13.5 кг"
// Когда всё в одном месте — формат прежний:
//   "Карась ×1 (0.3 кг) — Итого: 1 рыба, 0.3 кг"
function buildDailySummary(items: CatchDTO[]): string | null {
  if (items.length <= 1) return null;

  // Группировка по месту
  const spotMap = new Map<string, { spotName: string; catches: CatchDTO[] }>();
  for (const c of items) {
    const spotId = c.spotId;
    if (!spotMap.has(spotId)) {
      spotMap.set(spotId, { spotName: c.spot?.name ?? "Без места", catches: [] });
    }
    spotMap.get(spotId)!.catches.push(c);
  }
  const spotGroups = Array.from(spotMap.values());

  // По каждому месту — список видов с количеством и весом
  const perSpotParts = spotGroups.map((sg) => {
    const perSpecies = new Map<string, { count: number; totalKg: number }>();
    for (const c of sg.catches) {
      const e = perSpecies.get(c.species) ?? { count: 0, totalKg: 0 };
      e.count += 1;
      e.totalKg += c.weightKg;
      perSpecies.set(c.species, e);
    }
    const speciesParts = Array.from(perSpecies.entries()).map(([sp, e]) => {
      return `${speciesLabel(sp)} ×${e.count} (${e.totalKg.toFixed(1)} кг)`;
    });
    // Когда место одно — не пишем его название в префикс (просто виды)
    if (spotGroups.length === 1) return speciesParts.join(", ");
    return `${sg.spotName}: ${speciesParts.join(", ")}`;
  });

  const totalCount = items.length;
  const totalKg = items.reduce((s, c) => s + c.weightKg, 0);
  return `${perSpotParts.join("; ")} — Итого: ${totalCount} ${pluralizeFish(totalCount)}, ${totalKg.toFixed(1)} кг`;
}

// Группировка уловов по месту. Возвращает массив групп в порядке первого
// появления места в течение дня. Используется для отображения погоды
// по каждому месту отдельно (вместо одного усреднённого блока).
function groupCatchesBySpot(items: CatchDTO[]): Array<{ spotName: string; catches: CatchDTO[] }> {
  const map = new Map<string, { spotName: string; catches: CatchDTO[] }>();
  for (const c of items) {
    const spotId = c.spotId;
    if (!map.has(spotId)) {
      map.set(spotId, { spotName: c.spot?.name ?? "Без места", catches: [] });
    }
    map.get(spotId)!.catches.push(c);
  }
  return Array.from(map.values());
}

// Усреднённая погода за день из snapshot'ов всех уловов.
// airTemp/windSpeed/pressure — среднее арифметическое.
// windDir — средний вектор (через sin/cos), т.к. нельзя просто усреднять градусы.
function getWeatherFromCatches(items: CatchDTO[]): {
  waterTemp: number | null;
  airTemp: number | null;
  windSpeed: number | null;
  windDir: number | null;
  pressure: number | null;
} | null {
  const withSnapshot = items.filter(c =>
    c.airTemp != null || c.windSpeed != null || c.pressure != null || c.waterTemp != null
  );
  if (withSnapshot.length === 0) return null;

  // Среднее арифметическое для числовых полей
  const avg = (vals: number[]): number =>
    vals.reduce((a, b) => a + b, 0) / vals.length;

  const waterTemps = withSnapshot.map(c => c.waterTemp).filter((v): v is number => v != null);
  const airTemps = withSnapshot.map(c => c.airTemp).filter((v): v is number => v != null);
  const windSpeeds = withSnapshot.map(c => c.windSpeed).filter((v): v is number => v != null);
  const pressures = withSnapshot.map(c => c.pressure).filter((v): v is number => v != null);

  // Направление ветра — средний вектор через sin/cos
  const windDirs = withSnapshot.map(c => c.windDir).filter((v): v is number => v != null);
  let avgWindDir: number | null = null;
  if (windDirs.length > 0) {
    const rad = Math.PI / 180;
    const sinSum = windDirs.reduce((s, d) => s + Math.sin(d * rad), 0);
    const cosSum = windDirs.reduce((s, d) => s + Math.cos(d * rad), 0);
    // Если обе суммы ~0 — ветер переменный (разные направления за день)
    if (Math.abs(sinSum) > 0.01 || Math.abs(cosSum) > 0.01) {
      avgWindDir = Math.round((Math.atan2(sinSum, cosSum) / rad + 360) % 360);
    }
  }

  return {
    waterTemp: waterTemps.length > 0 ? Math.round(avg(waterTemps) * 10) / 10 : null,
    airTemp: airTemps.length > 0 ? Math.round(avg(airTemps) * 10) / 10 : null,
    windSpeed: windSpeeds.length > 0 ? Math.round(avg(windSpeeds) * 10) / 10 : null,
    windDir: avgWindDir,
    pressure: pressures.length > 0 ? Math.round(avg(pressures) * 10) / 10 : null,
  };
}

export function DiaryTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { currentSpotId } = useAppStore();
  const [addOpen, setAddOpen] = useState(false);

  const spotsQ = useQuery<{ spots: SpotDTO[] }>({ queryKey: ["spots"], queryFn: api.spots.list });
  const spots = spotsQ.data?.spots ?? [];

  // No filters — show all catches across all spots and species.
  const catchesQ = useQuery<{ catches: CatchDTO[] }>({
    queryKey: ["catches"],
    queryFn: () => api.catches.list({}),
  });

  const deleteM = useMutation({
    mutationFn: (id: string) => api.catches.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["catches"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  // Удаление группы одинаковых уловов (все сразу)
  const deleteGroupM = useMutation({
    mutationFn: async (ids: string[]) => {
      await Promise.all(ids.map(id => api.catches.remove(id)));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["catches"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      toast({ title: "Удалено" });
    },
  });

  // Group by date (descending)
  const groups = useMemo(() => {
    if (!catchesQ.data) return [];
    const map = new Map<string, CatchDTO[]>();
    for (const c of catchesQ.data.catches) {
      const d = new Date(c.caughtAt);
      const dayKey = format(d, "yyyy-MM-dd");
      if (!map.has(dayKey)) map.set(dayKey, []);
      map.get(dayKey)!.push(c);
    }
    const out = Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
    return out.map(([day, items]) => ({
      day,
      label: format(new Date(day + "T12:00:00Z"), "d MMMM yyyy, EEEE", { locale: ruLocale }),
      items: items.sort((a, b) => (a.caughtAt < b.caughtAt ? 1 : -1)),
    }));
  }, [catchesQ.data]);

  const hasCatches = !!catchesQ.data && catchesQ.data.catches.length > 0;

  // Web Share API handler — falls back to clipboard copy when unsupported.
  function handleShare(dateLabel: string, summary: string) {
    const shareText = `${dateLabel}: ${summary}`;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      void navigator
        .share({ title: "Улов за день", text: shareText })
        .catch(() => {
          // user dismissed — no-op
        });
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareText);
      toast({ title: "Скопировано", description: "Сводка скопирована в буфер обмена" });
    } else {
      toast({ title: "Не удалось поделиться", variant: "destructive" });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Дневник улова</h2>
        {/* Only show inline "+ Добавить улов" button when list is non-empty AND not in read-only demo mode.
            Empty state shows its own "+ Добавить улов" button. */}
        {hasCatches && !isReadOnlyMode() && (
          <Button size="sm" variant="outline" onClick={() => setAddOpen(true)} disabled={spots.length === 0}>
            <Plus className="h-4 w-4 mr-1" /> Добавить улов
          </Button>
        )}
      </div>

      {spots.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="Нет мест"
          description="Добавьте рыболовное место, чтобы записывать уловы"
          action={<Button onClick={() => useAppStore.getState().setSettingsOpen(true)}>Открыть настройки</Button>}
        />
      ) : catchesQ.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-20 w-full" />)}
        </div>
      ) : !hasCatches ? (
        <EmptyState
          icon={Fish}
          title={isReadOnlyMode() ? "Дневник пуст" : "Пока пусто"}
          description={isReadOnlyMode() ? "В демо-версии дневник недоступен для записи" : "Запишите свой первый улов — он появится здесь и попадёт в аналитику"}
          action={isReadOnlyMode() ? undefined : <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4 mr-1" /> Добавить улов</Button>}
        />
      ) : (
        <div className="space-y-3">
          {groups.map((g) => {
            const summary = buildDailySummary(g.items);
            // Группируем уловы по месту — показываем погоду по каждому отдельно,
            // а не одно усреднённое значение (когда мест несколько, усреднение
            // сбивает с толку: погода на Смеринке и Шкотовке может сильно
            // отличаться).
            const spotGroups = groupCatchesBySpot(g.items);
            const spotWeathers = spotGroups.map(sg => ({
              spotName: sg.spotName,
              weather: getWeatherFromCatches(sg.catches),
            }));
            const isMultiSpot = spotWeathers.length > 1;
            return (
              <div key={g.day} className="space-y-1.5">
                <div className="text-xs text-muted-foreground font-medium px-1 capitalize">{g.label}</div>
                {summary && (
                  <div className="rounded-lg bg-muted/50 border border-border/60 px-3 py-2 flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-0.5">Сводка за день</div>
                      <div className="text-sm text-foreground leading-snug">{summary}</div>
                      {/* Погода за день */}
                      {!isMultiSpot ? (
                        // Одно место — одна строка погоды (как раньше)
                        spotWeathers[0]?.weather && (
                          <WeatherLine weather={spotWeathers[0].weather} />
                        )
                      ) : (
                        // Несколько мест — погода по каждому отдельно
                        <div className="mt-1 space-y-0.5">
                          <div className="text-[10px] uppercase tracking-wide text-muted-foreground/80 mb-0.5">
                            Погода по местам:
                          </div>
                          {spotWeathers.map((sw, i) => (
                            <div key={i} className="text-[10px] text-muted-foreground">
                              <span className="text-foreground/80 font-medium">{sw.spotName}:</span>{" "}
                              {sw.weather ? (
                                <WeatherLine weather={sw.weather} inline />
                              ) : (
                                <span className="text-muted-foreground/60">нет snapshot</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
                      onClick={() => handleShare(g.label, summary)}
                      aria-label="Поделиться"
                      title="Поделиться"
                    >
                      <Share2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
                <div className="space-y-1.5">
                  {(() => {
                    // Группируем одинаковые уловы (вид + вес + длина + наживка + место)
                    // в одну карточку с пометкой ×N. Если в группе 1 улов — показываем как раньше.
                    type Group = { key: string; items: typeof g.items; count: number };
                    const groupsMap = new Map<string, Group>();
                    for (const c of g.items) {
                      const key = `${c.species}|${c.weightKg}|${c.lengthCm ?? ""}|${c.bait ?? ""}|${c.spotId}`;
                      const existing = groupsMap.get(key);
                      if (existing) {
                        existing.items.push(c);
                        existing.count++;
                      } else {
                        groupsMap.set(key, { key, items: [c], count: 1 });
                      }
                    }
                    const grouped = Array.from(groupsMap.values());

                    return grouped.map((grp) => {
                      const c = grp.items[0]; // представитель группы
                      const sp = c.species;
                      const known = isKnownSpecies(sp);
                      const color = known ? SPECIES_COLORS[sp] : undefined;
                      const isBatch = grp.count > 1;
                      return (
                      <Card key={c.id} className="border-border">
                        <CardContent className="flex items-center gap-3 py-2.5">
                          <div className="flex -space-x-2 shrink-0">
                            <div
                              className="w-12 h-12 rounded-lg overflow-hidden flex items-center justify-center bg-muted border border-border"
                              style={color ? { boxShadow: `inset 0 0 0 2px ${color}22` } : undefined}
                            >
                              {known ? (
                                <img
                                  src={FISH_IMAGES[sp] ?? "/fish/karas.png"}
                                  alt={SPECIES_LABELS[sp]}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Fish className="h-6 w-6 text-muted-foreground" aria-label="Разнорыбица" />
                              )}
                            </div>
                            {c.photo && (
                              <img
                                src={c.photo}
                                alt="Фото улова"
                                className="w-7 h-7 rounded-md object-cover border border-background shadow-sm shrink-0 bg-muted"
                                title="Фото улова"
                              />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold">{speciesLabel(sp)}</span>
                              {isBatch ? (
                                <>
                                  <Badge variant="default" className="text-xs">×{grp.count}</Badge>
                                  <Badge variant="secondary" className="text-xs">по {c.weightKg.toFixed(2)} кг</Badge>
                                </>
                              ) : (
                                <Badge variant="secondary" className="text-xs">{c.weightKg.toFixed(2)} кг</Badge>
                              )}
                              {c.lengthCm && <Badge variant="outline" className="text-xs">{c.lengthCm} см</Badge>}
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              {format(new Date(c.caughtAt), "HH:mm")}
                              {c.spot ? ` · ${c.spot.name}` : ""}
                              {c.bait ? ` · ${c.bait}` : ""}
                            </div>
                            {c.notes && (
                              <div className="text-[11px] text-muted-foreground mt-0.5 italic line-clamp-2">{c.notes}</div>
                            )}
                            {c.predictedScore != null && (
                              <div className="text-[10px] text-muted-foreground mt-0.5">
                                Прогноз был: {Math.round(c.predictedScore)}%
                              </div>
                            )}
                          </div>
                          {/* Hide delete button in demo read-only mode */}
                          {!isReadOnlyMode() && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-muted-foreground hover:text-destructive shrink-0"
                              onClick={() => {
                                if (isBatch) {
                                  deleteGroupM.mutate(grp.items.map(item => item.id));
                                } else {
                                  deleteM.mutate(c.id);
                                }
                              }}
                              aria-label={isBatch ? `Удалить все (${grp.count})` : "Удалить"}
                              title={isBatch ? `Удалить все (${grp.count})` : "Удалить"}
                              disabled={deleteGroupM.isPending || deleteM.isPending}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </CardContent>
                      </Card>
                      );
                    });
                  })()}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AddCatchDialog open={addOpen} onOpenChange={setAddOpen} spots={spots} />
    </div>
  );
}

// Строка погоды — набор inline-чипов (Вода / Воздух / Ветер / Давление).
// Используется в сводке за день:
//   - block (по умолчанию): чипы с иконками, flex-wrap — для одного места
//   - inline: компактная строка с разделителями " · " — когда мест несколько
//     и погода показана по буллитам «Место: <погода>»
function WeatherLine({
  weather,
  inline = false,
}: {
  weather: {
    waterTemp: number | null;
    airTemp: number | null;
    windSpeed: number | null;
    windDir: number | null;
    pressure: number | null;
  };
  inline?: boolean;
}) {
  // Compact text representation for inline mode
  if (inline) {
    const parts: string[] = [];
    if (weather.waterTemp != null) parts.push(`Вода ${Math.round(weather.waterTemp)}°C`);
    if (weather.airTemp != null)  parts.push(`Воздух ${Math.round(weather.airTemp)}°C`);
    if (weather.windSpeed != null) {
      const dir = weather.windDir != null ? ` ${windDirLabel(weather.windDir) ?? ""}` : "";
      parts.push(`${weather.windSpeed.toFixed(1)}${dir} м/с`);
    }
    if (weather.pressure != null) parts.push(`${Math.round(weather.pressure)} мм`);
    return <span className="inline">{parts.join(" · ")}</span>;
  }

  // Block mode — chips with icons, flex-wrap
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[10px] text-muted-foreground">
      {weather.waterTemp != null && (
        <span className="flex items-center gap-0.5">
          <ThermometerSun className="h-3 w-3" />
          Вода {Math.round(weather.waterTemp)}°C
        </span>
      )}
      {weather.airTemp != null && (
        <span className="flex items-center gap-0.5">
          <ThermometerSun className="h-3 w-3" />
          Воздух {Math.round(weather.airTemp)}°C
        </span>
      )}
      {weather.windSpeed != null && (
        <span className="flex items-center gap-0.5">
          <Wind className="h-3 w-3" />
          {weather.windSpeed.toFixed(1)} м/с
          {weather.windDir != null && ` ${windDirLabel(weather.windDir) ?? ""}`}
        </span>
      )}
      {weather.pressure != null && (
        <span className="flex items-center gap-0.5">
          <Gauge className="h-3 w-3" />
          {Math.round(weather.pressure)} мм
        </span>
      )}
    </div>
  );
}
