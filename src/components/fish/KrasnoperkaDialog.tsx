"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Waves, Fish, MapPin, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AreaChart, Area, ResponsiveContainer, Tooltip, XAxis, YAxis,
  ReferenceLine,
} from "recharts";

interface KrasnoperkaDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

const STATUS_COLORS: Record<string, string> = {
  ready: "text-emerald-600 bg-emerald-50 border-emerald-200",
  starting: "text-amber-600 bg-amber-50 border-amber-200",
  fading: "text-blue-600 bg-blue-50 border-blue-200",
  winter: "text-indigo-600 bg-indigo-50 border-indigo-200",
  early: "text-orange-600 bg-orange-50 border-orange-200",
  unknown: "text-muted-foreground bg-muted border-border",
};

const OVERALL_BANNER: Record<string, string> = {
  ready: "bg-emerald-600 text-white",
  starting: "bg-amber-500 text-white",
  fading: "bg-blue-600 text-white",
  winter: "bg-indigo-600 text-white",
  early: "bg-orange-500 text-white",
  unknown: "bg-muted text-muted-foreground",
};

// Описание краснопёрки — динамическое по сезону (по текущему месяцу).
// Время года определяет, какой текст показать в шапке диалога:
//   весна (март-май) — весенний жор перед нерестом
//   лето (июнь-август) — взрослая в море
//   осень (сентябрь-ноябрь) — миграция в реки на зимовку
//   зима (декабрь-февраль) — на зимовальных ямах
function getSeasonalDescription(): string {
  const month = new Date().getMonth() + 1; // 1-12
  if (month === 12 || month === 1 || month === 2) {
    return "Краснопёрка — полупроходная рыба. Зимой в зимовальных ямах в реках, не питается. Сезон откроется весной после ледохода.";
  }
  if (month >= 6 && month <= 8) {
    return "Краснопёрка — полупроходная рыба. Летом взрослая в море, в устьях только мелочь. Сезон откроется осенью при похолодании.";
  }
  if (month >= 3 && month <= 5) {
    return "Краснопёрка — полупроходная рыба. Зимой в реках на ямах. Весной поднялась и активно питается перед нерестом. Жор при прогреве воды до 4–16°C.";
  }
  // Sep-Nov (autumn)
  return "Краснопёрка — полупроходная рыба. Живёт в море, осенью заходит в реки на зимовку. Пороги миграции отличаются по заливам: Амурский — заход при SST 16°C (крупная краснопёрка в Смеринке, некоторых местах Раздольной), Уссурийский — при SST ≤ 6°C (в Артемовку/Шкотовку).";
}

export function KrasnoperkaDialog({ open, onOpenChange }: KrasnoperkaDialogProps) {
  const q = useQuery({
    queryKey: ["krasnoperka"],
    queryFn: api.krasnoperka,
    enabled: open, // fetch only when dialog is open
    staleTime: 30 * 60 * 1000, // 30 min — same as forecast cache
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto nice-scroll">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Fish className="h-5 w-5 text-red-600" />
            Краснопёрка — прогноз хода
          </DialogTitle>
          <DialogDescription>
            {getSeasonalDescription()}
          </DialogDescription>
        </DialogHeader>

        {q.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : q.isError ? (
          <div className="text-sm text-destructive">
            Не удалось загрузить SST: {(q.error as Error)?.message}
          </div>
        ) : !q.data ? null : (
          <div className="space-y-3">
            {/* Баннер «Сезон жидкой воды закрыт» — когда avg3 ≤ -2 °C.
                Показываем ПЕРЕД overall-баннером, потому что это важнее:
                даже если краснопёрка на ямах или ещё в море, ловить с
                берега невозможно — реки во льду. Не блокирует ничего,
                просто информирует. */}
            {q.data.iceCoverSeason && (
              <div className="rounded-lg p-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-400/40 text-blue-700 dark:text-blue-300 space-y-1">
                <div className="text-sm font-semibold flex items-center gap-1.5">
                  <Waves className="h-4 w-4" />
                  Реки Приморья во льду
                </div>
                <div className="text-[11px] leading-snug opacity-90">
                  Ловля краснопёрки с берега невозможна. Сезон жидкой воды закрыт —
                  откроется весной после ледохода.
                </div>
              </div>
            )}

            {/* Overall status banner */}
            <div className={cn("rounded-lg p-4 text-center", OVERALL_BANNER[q.data.overall])}>
              <div className="text-lg font-bold">{q.data.overallLabel}</div>
              <div className="text-xs opacity-90 mt-1 flex items-center justify-center gap-1">
                <Clock className="h-3 w-3" />
                {new Date(q.data.fetchedAt).toLocaleString("ru-RU")}
              </div>
            </div>

            {/* Per-bay cards */}
            {q.data.bays.map((bay) => {
              // Человек-читаемые метки фазы прилива
              const tideLabel: Record<string, string> = {
                rising: "↑ Прилив",
                falling: "↓ Отлив",
                high: "Высокий прилив",
                low: "Низкий отлив",
                unknown: "—",
              };
              const tideColor: Record<string, string> = {
                rising: "text-emerald-600",
                falling: "text-amber-600",
                high: "text-blue-600",
                low: "text-orange-600",
                unknown: "text-muted-foreground",
              };
              return (
                <div
                  key={bay.name}
                  className={cn(
                    "rounded-lg border p-3 space-y-2",
                    STATUS_COLORS[bay.status]
                  )}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-medium">
                      <Waves className="h-4 w-4" />
                      {bay.name}
                    </div>
                    <span className="text-2xl font-bold">
                      {bay.sst != null ? `${bay.sst}°C` : "—"}
                    </span>
                  </div>
                  <div className="text-sm font-medium">{bay.label}</div>
                  <div className="text-xs opacity-90">{bay.description}</div>
                  {/* Прилив/отлив — текущий уровень и фаза */}
                  {bay.seaLevel != null && (
                    <div className="flex items-center justify-between text-xs bg-black/5 rounded px-2 py-1">
                      <span className="flex items-center gap-1 opacity-80">
                        <Waves className="h-3 w-3" />
                        Уровень моря
                      </span>
                      <span className="font-semibold tabular-nums">
                        {bay.seaLevel > 0 ? "+" : ""}{bay.seaLevel.toFixed(2)} м
                      </span>
                    </div>
                  )}
                  {/* Фаза прилива убрана из карточек заливов — показывается только на графике ниже */}
                  {bay.minSeaLevel != null && bay.maxSeaLevel != null && (
                    <div className="text-[10px] opacity-70">
                      Диапазон за 3 дня: {bay.minSeaLevel.toFixed(2)}…{bay.maxSeaLevel.toFixed(2)} м
                    </div>
                  )}
                  <div className="text-[10px] opacity-70 flex items-center gap-1">
                    <MapPin className="h-3 w-3" />
                    {bay.latitude.toFixed(4)}, {bay.longitude.toFixed(4)}
                  </div>
                </div>
              );
            })}

            {/* Приливы/отливы на 2 дня — для каждого залива */}
            {q.data.bays.some(b => b.seaLevelHourly.length > 0) && (
              <TideForecastCard bays={q.data.bays} />
            )}

            {/* River mouths info */}
            <div className="rounded-lg border border-border bg-card p-3 space-y-1.5 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">Устья рек в заливах:</div>
              <div>• <b>Амурский залив</b> — Раздольная (Суйфун)</div>
              <div>• <b>Уссурийский залив</b> — Артемовка (Майхе), Шкотовка</div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// =================== Приливы и отливы — Владивосток ===================
function TideForecastCard({ bays }: {
  bays: {
    name: string;
    seaLevel: number | null;
    seaLevelHourly: { time: string; level: number | null }[];
    tideExtremes: { time: string; level: number; type: "high" | "low" }[];
  }[];
}) {
  const bay = bays[0];
  if (!bay) return null;

  // Данные: idx = числовой индекс (0..N), используется как XAxis dataKey.
  // Это решает проблему дублирующихся timeLabel — ReferenceLine и точки
  // позиционируются по idx, а не по строковому времени.
  const chartData = bay.seaLevelHourly.map((h, i) => ({
    idx: i,
    time: h.time,
    timeLabel: h.time.slice(11, 16),
    dateLabel: h.time.slice(5, 10),
    level: h.level,
  }));

  // Map: time → extreme (для dot renderer)
  const extremeMap = new Map<string, { type: "high" | "low" }>();
  for (const e of bay.tideExtremes) {
    extremeMap.set(e.time, { type: e.type });
  }

  // Y-domain
  const validLevels = chartData.map(d => d.level).filter((v): v is number => v != null);
  const yMin = validLevels.length > 0 ? Math.min(...validLevels) : -0.5;
  const yMax = validLevels.length > 0 ? Math.max(...validLevels) : 0.5;
  const yRange = Math.max(yMax - yMin, 0.05);
  const yDomain: [number, number] = [
    Math.round((yMin - yRange * 0.15) * 100) / 100,
    Math.round((yMax + yRange * 0.15) * 100) / 100,
  ];

  // Индекс текущего часа — для вертикальной линии
  const nowIdx = (() => {
    const d = new Date();
    const h = String(d.getHours()).padStart(2, "0");
    return chartData.findIndex(c => c.timeLabel === `${h}:00`);
  })();

  const gradId = "tideGrad";

  return (
    <div className="rounded-lg border border-border bg-card p-3 space-y-2">
      <div className="text-xs font-semibold uppercase tracking-wide text-foreground flex items-center gap-1.5">
        <Waves className="h-4 w-4 text-secondary" /> Приливы и отливы — Владивосток
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chartData} margin={{ top: 20, right: 8, left: 4, bottom: 0 }}>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.6} />
                <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.15} />
              </linearGradient>
            </defs>
            {/* XAxis — dataKey=idx (число), tickFormatter показывает время */}
            <XAxis
              dataKey="idx"
              type="number"
              domain={[0, chartData.length - 1]}
              tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
              tickFormatter={(v: number) => {
                const d = chartData[Math.round(v)];
                return d ? d.timeLabel : "";
              }}
              interval={5}
              tickLine={false}
              axisLine={{ stroke: "var(--muted)" }}
            />
            <YAxis
              tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
              tickFormatter={(v: number) => `${v.toFixed(1)}м`}
              domain={yDomain}
              tickLine={false}
              axisLine={false}
              width={38}
            />
            {/* Вертикальная линия текущего времени — по числовому индексу */}
            {nowIdx >= 0 && (
              <ReferenceLine
                x={nowIdx}
                stroke="#ef4444"
                strokeWidth={1.5}
                strokeDasharray="4 2"
              />
            )}
            <Tooltip
              contentStyle={{
                background: "var(--card)", border: "1px solid var(--border)",
                borderRadius: 4, fontSize: 10, padding: "4px 8px",
              }}
              formatter={(v: unknown) => v != null ? `${(v as number).toFixed(2)} м` : "—"}
              labelFormatter={(_, payload) => {
                const p = payload?.[0]?.payload as { dateLabel?: string; timeLabel?: string } | undefined;
                return p ? `${p.dateLabel} ${p.timeLabel}` : "";
              }}
            />
            <Area
              type="monotone"
              dataKey="level"
              stroke="#1e40af"
              strokeWidth={2}
              fill={`url(#${gradId})`}
              connectNulls
              isAnimationActive={false}
              // Кастомный dot renderer — точки только на экстремумах.
              // Время — помельче (fontSize=9) и полупрозрачное (opacity 0.7).
              dot={(props: {
                cx?: number;
                cy?: number;
                payload?: { time?: string };
              }) => {
                const { cx, cy, payload } = props;
                if (cx == null || cy == null || !payload?.time) return <g key="e" />;
                const extreme = extremeMap.get(payload.time);
                if (!extreme) return <g key={`s-${payload.time}`} />;
                const isHigh = extreme.type === "high";
                const color = isHigh ? "#1e40af" : "#dc2626";
                const label = payload.time.slice(11, 16);
                const ly = isHigh ? cy - 12 : cy + 16;
                return (
                  <g key={`x-${payload.time}`}>
                    <circle cx={cx} cy={cy} r={4} fill={color} stroke="white" strokeWidth={1.5} />
                    <text
                      x={cx} y={ly} textAnchor="middle"
                      fontSize={9} fontWeight="600" fill={color} opacity={0.75}
                    >{label}</text>
                  </g>
                );
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-blue-800" />
            Прилив
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-600" />
            Отлив
          </span>
        </div>
      </div>

      {/* Объяснение природы приливов — возвращено по запросу пользователя. */}
      {/* tideschart.com указан как внешний источник для точных времён экстремумов. */}
      <div className="text-[10px] text-muted-foreground leading-snug space-y-1">
        <p>
          У Владивостока полусуточный приливный цикл — два прилива и два отлива в сутки.
          Амплитуда небольшая, около 0.4–0.5 м: море здесь почти замкнутое, приливная
          волна из Мирового океана заходит через проливы и сильно затухает.
        </p>
        <p>
          Синие точки — высокий прилив, красные — низкий отлив. Время — локальное
          (Владивосток GMT+10). Точные времена экстремумов и прогнозы можно
          посмотреть на{" "}
          <a
            href="https://www.tideschart.com/Russia/Primorskiy-(Maritime)-Kray/Tavrichanka/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 dark:text-blue-400 underline"
          >tideschart.com</a>
          {" "}— там используются локальные гидродинамические модели, которые точнее
          нашего источника (Copernicus Marine через Open-Meteo, разрешение ~9 км).
        </p>
      </div>
    </div>
  );
}
