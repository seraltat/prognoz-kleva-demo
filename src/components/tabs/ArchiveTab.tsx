"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type SpotDTO } from "@/lib/api";
import { useAppStore } from "@/store/app-store";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/fish/EmptyState";
import { SpotSelector } from "@/components/fish/SpotSelector";
import {
  LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid,
  ReferenceLine, Legend,
} from "recharts";
// ReferenceLine уже импортирован — используем для вертикальной линии "сейчас"
import { Waves, Gauge, ThermometerSun, CloudRain, Wind } from "lucide-react";
import type { ArchiveWeatherDTO } from "@/app/api/archive/weather/route";
import type { ArchiveKrasnoperkaDTO } from "@/app/api/archive/krasnoperka/route";

// Пороги SST для краснопёрки — ОТЛИЧАЮТСЯ ПО ЗАЛИВАМ (по реальным наблюдениям):
//   Амурский залив (Tavrichanka / Смеринка / Раздольная):
//     > 16°C  → "Рано" (краснопёрка ещё в море)
//     15–16°C → "Начинается заход!" (возможно появление крупной краснопёрки)
//     9–15°C  → "Пробуй — должна ловиться!" (крупная краснопёрка ловится)
//     4–9°C   → "Спад активности"
//     < 4°C   → "На ямах"
//   Уссурийский залив (Shkotovo / Артемовка / Шкотовка):
//     > 6°C   → "Пока хода нет"
//     ≤ 6°C   → "Начинается заход"
//     < 2°C   → "На ямах"
// График SST на ArchiveTab показывает оба залива, поэтому отображаем пороги
// обоих заливов. Линия «Начинается заход» в Амурском проведена на 16 °C
// (а не 15 °C) — порог 15 и 16 визуально сливаются, оставляем одну линию.
// В тексте-объяснении ниже порог >16 °C = «Рано» всё равно описан отдельно.
const SST_THRESHOLDS = [
  { value: 16, label: "Амурский: Начинается заход",    color: "#f97316" },
  { value: 9,  label: "Амурский: Спад активности",     color: "#3b82f6" },
  { value: 6,  label: "Уссурийский: Начинается заход", color: "#10b981" },
  { value: 4,  label: "На ямах",                       color: "#6366f1" },
];

const PERIOD_OPTIONS = [
  { days: 3,  label: "3 дня"   },
  { days: 7,  label: "7 дней"  },
  { days: 14, label: "14 дней" },
  { days: 30, label: "30 дней" },
];

const SST_PERIOD_OPTIONS = [
  { days: 30,  label: "30 дней" },
  { days: 60,  label: "60 дней" },
  { days: 90,  label: "90 дней" },
  { days: 180, label: "Полгода" },
];

export function ArchiveTab() {
  const { currentSpotId } = useAppStore();
  const [weatherDays, setWeatherDays] = useState(3);
  const [sstDays, setSstDays] = useState(30);

  // Локальное смещение часового пояса пользователя в часах.
  // getTimezoneOffset() возвращает смещение в минутах со знаком наоборот
  // (для GMT+10 возвращает -600), поэтому берём -offset/60.
  // На сервере (SSR) — нет window, поэтому проверяем typeof window.
  const tzOffsetHours = typeof window !== "undefined"
    ? -new Date().getTimezoneOffset() / 60
    : 10; // fallback для SSR — Vladivostok

  const spotsQ = useQuery<{ spots: SpotDTO[] }>({ queryKey: ["spots"], queryFn: api.spots.list });
  const spot = spotsQ.data?.spots.find((s) => s.id === currentSpotId) ?? null;

  // Запрашиваем архив погоды, только если выбран spot
  const archiveWeatherQ = useQuery<ArchiveWeatherDTO>({
    queryKey: ["archive-weather", currentSpotId, weatherDays, tzOffsetHours],
    queryFn: () => api.archiveWeather(spot!.latitude, spot!.longitude, weatherDays, tzOffsetHours),
    enabled: !!spot,
    staleTime: 60 * 60 * 1000, // 1 hour cache — исторические данные не меняются часто
  });

  // Архив SST — не зависит от spot, запрашиваем всегда
  const archiveKrasnoperkaQ = useQuery<ArchiveKrasnoperkaDTO>({
    queryKey: ["archive-krasnoperka", sstDays, tzOffsetHours],
    queryFn: () => api.archiveKrasnoperka(sstDays, tzOffsetHours),
    staleTime: 60 * 60 * 1000,
  });

  if (spotsQ.data && spotsQ.data.spots.length === 0) {
    return <EmptyState title="Нет мест" description="Добавьте место в настройках" />;
  }

  if (!currentSpotId || !spot) {
    return (
      <div className="space-y-4">
        <SpotSelector onAddSpot={() => useAppStore.getState().setSettingsOpen(true)} />
        <EmptyState title="Выберите место" description="Для отображения архива погоды" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SpotSelector onAddSpot={() => useAppStore.getState().setSettingsOpen(true)} />

      {/* Заголовок */}
      <Card className="border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Архив погоды и SST</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground pt-0">
          Исторические данные за период — давление, температура, ветер в месте {spot.name}.
          SST Амурского и Уссурийского заливов — ход краснопёрки.
          Источник: Open-Meteo (ERA5 + Copernicus Marine).
        </CardContent>
      </Card>

      {/* График давления */}
      <PressureCard
        q={archiveWeatherQ}
        spotName={spot.name}
        days={weatherDays}
        onDaysChange={setWeatherDays}
      />

      {/* График температуры воздуха */}
      <TemperatureCard q={archiveWeatherQ} days={weatherDays} />

      {/* График скорости ветра */}
      <WindCard q={archiveWeatherQ} days={weatherDays} />

      {/* График направления ветра — компасные румбы по оси Y */}
      <WindDirCard q={archiveWeatherQ} days={weatherDays} />

      {/* График осадков */}
      <PrecipitationCard q={archiveWeatherQ} days={weatherDays} />

      {/* График SST заливов */}
      <SSTCard q={archiveKrasnoperkaQ} days={sstDays} onDaysChange={setSstDays} />
    </div>
  );
}

// Адаптивный шаг выборки точек для графика — зависит от периода:
//   3 дня  → каждый час (72 точки)
//   7 дней → каждые 2 часа (84 точки)
//   14 дней → каждые 6 часов (56 точек)
//   30 дней → каждые 6 часов (120 точек)
function getChartStep(days: number): number {
  if (days <= 3) return 1;
  if (days <= 7) return 2;
  return 6;
}

// Текущее время в формате "MM-DD HH:00" — для вертикальной линии на графиках
function getNowTimeStr(): string {
  const d = new Date();
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:00`;
}

// =================== Карточка давления ===================
function PressureCard({
  q, spotName, days, onDaysChange,
}: {
  q: ReturnType<typeof useQuery<ArchiveWeatherDTO>>;
  spotName: string;
  days: number;
  onDaysChange: (d: number) => void;
}) {
  const step = getChartStep(days);
  const chartData = (q.data?.hours ?? [])
    .filter((_, i) => i % step === 0)
    .map(h => ({
      time: h.time.slice(5, 16).replace("T", " "),
      pressure: h.pressureMmHg,
      trend: h.pressureTrend,
    }));

  // Текущее время для вертикальной линии — "MM-DD HH:00"
  const nowTimeStr = getNowTimeStr();
  const hasNowLine = chartData.some(d => d.time === nowTimeStr);

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2 justify-between">
          <span className="flex items-center gap-2">
            <Gauge className="h-5 w-5 text-primary" />
            Давление — {spotName}
          </span>
          <PeriodSwitcher options={PERIOD_OPTIONS} value={days} onChange={onDaysChange} />
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {q.isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : q.isError ? (
          <EmptyState title="Ошибка загрузки" description={(q.error as Error)?.message} />
        ) : !q.data || chartData.length === 0 ? (
          <EmptyState title="Нет данных" />
        ) : (
          <>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" opacity={0.4} />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                    tickFormatter={(v: string) => v.slice(5, 10)}  // "MM-DD"
                    interval="preserveStartEnd"
                    minTickGap={20}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    tickFormatter={(v: number) => `${Math.round(v)}`}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--card)", border: "1px solid var(--border)",
                      borderRadius: 8, fontSize: 11,
                    }}
                    formatter={(v: number) => [`${v} мм`, "Давление"]}
                    labelFormatter={(v: string) => v}
                  />
                  {hasNowLine && (
                    <ReferenceLine x={nowTimeStr} stroke="#ef4444" strokeWidth={1.5} strokeDasharray="4 2" />
                  )}
                  <ReferenceLine y={750} stroke="var(--muted-foreground)" strokeDasharray="2 2" />
                  <ReferenceLine y={765} stroke="var(--muted-foreground)" strokeDasharray="2 2" />
                  <Line
                    type="monotone"
                    dataKey="pressure"
                    stroke="#2d5a3d"
                    strokeWidth={1.5}
                    dot={false}
                    activeDot={{ r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="text-[10px] text-muted-foreground mt-1 flex items-center justify-between">
              <span>Оптимальный диапазон: 745–765 мм</span>
              <span>
                мин: {Math.min(...chartData.map(d => d.pressure)).toFixed(0)} ·
                макс: {Math.max(...chartData.map(d => d.pressure)).toFixed(0)} ·
                тек: {(chartData.find(d => d.time === nowTimeStr)?.pressure ?? chartData[chartData.length - 1].pressure).toFixed(0)}
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// =================== Карточка температуры воздуха ===================
function TemperatureCard({
  q, days,
}: {
  q: ReturnType<typeof useQuery<ArchiveWeatherDTO>>;
  days: number;
}) {
  const step = getChartStep(days);
  const chartData = (q.data?.hours ?? [])
    .filter((_, i) => i % step === 0)
    .map(h => ({
      time: h.time.slice(5, 16).replace("T", " "),
      temp: h.temperature,
    }));
  const nowTimeStr = getNowTimeStr();
  const hasNowLine = chartData.some(d => d.time === nowTimeStr);

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <ThermometerSun className="h-5 w-5 text-accent" /> Температура воздуха
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {q.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : q.isError ? (
          <EmptyState title="Ошибка загрузки" description={(q.error as Error)?.message} />
        ) : !q.data || chartData.length === 0 ? (
          <EmptyState title="Нет данных" />
        ) : (
          <>
          <div className="h-40 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" opacity={0.4} />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                  tickFormatter={(v: string) => v.slice(5, 10)}
                  interval="preserveStartEnd"
                  minTickGap={20}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  tickFormatter={(v: number) => `${v}°`}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--card)", border: "1px solid var(--border)",
                    borderRadius: 8, fontSize: 11,
                  }}
                  formatter={(v: number) => [`${v}°C`, "Температура"]}
                />
                {hasNowLine && (
                  <ReferenceLine x={nowTimeStr} stroke="#ef4444" strokeWidth={1.5} strokeDasharray="4 2" />
                )}
                <Line
                  type="monotone"
                  dataKey="temp"
                  stroke="#d97706"
                  strokeWidth={1.5}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="text-[10px] text-muted-foreground mt-1 flex items-center justify-end">
            <span>
              мин: {Math.min(...chartData.map(d => d.temp)).toFixed(0)}° ·
              макс: {Math.max(...chartData.map(d => d.temp)).toFixed(0)}° ·
              тек: {(chartData.find(d => d.time === nowTimeStr)?.temp ?? chartData[chartData.length - 1].temp).toFixed(0)}°
            </span>
          </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// =================== Карточка скорости ветра ===================
function WindCard({
  q, days,
}: {
  q: ReturnType<typeof useQuery<ArchiveWeatherDTO>>;
  days: number;
}) {
  const step = getChartStep(days);
  const chartData = (q.data?.hours ?? [])
    .filter((_, i) => i % step === 0)
    .map(h => ({
      time: h.time.slice(5, 16).replace("T", " "),
      wind: h.windSpeed,
    }));
  const nowTimeStr = getNowTimeStr();
  const hasNowLine = chartData.some(d => d.time === nowTimeStr);

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Wind className="h-5 w-5 text-secondary" /> Скорость ветра (м/с)
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {q.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : q.isError ? (
          <EmptyState title="Ошибка загрузки" description={(q.error as Error)?.message} />
        ) : !q.data || chartData.length === 0 ? (
          <EmptyState title="Нет данных" />
        ) : (
          <>
          <div className="h-32 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" opacity={0.4} />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                  tickFormatter={(v: string) => v.slice(5, 10)}
                  interval="preserveStartEnd"
                  minTickGap={20}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  tickFormatter={(v: number) => `${v}`}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--card)", border: "1px solid var(--border)",
                    borderRadius: 8, fontSize: 11,
                  }}
                  formatter={(v: number) => [`${v} м/с`, "Ветер"]}
                />
                {hasNowLine && (
                  <ReferenceLine x={nowTimeStr} stroke="#ef4444" strokeWidth={1.5} strokeDasharray="4 2" />
                )}
                <Line
                  type="monotone"
                  dataKey="wind"
                  stroke="#5b8c5a"
                  strokeWidth={1.5}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="text-[10px] text-muted-foreground mt-1 flex items-center justify-end">
            <span>
              мин: {Math.min(...chartData.map(d => d.wind)).toFixed(0)} м/с ·
              макс: {Math.max(...chartData.map(d => d.wind)).toFixed(0)} м/с ·
              тек: {(chartData.find(d => d.time === nowTimeStr)?.wind ?? chartData[chartData.length - 1].wind).toFixed(0)} м/с
            </span>
          </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// =================== Карточка направления ветра ===================
// Направление ветра в градусах (0-360) — круглая величина, простая line-chart
// вводит в заблуждение из-за скачка 359° → 0°. Поэтому конвертируем в 8-румбовый
// компас (С, СВ, В, ЮВ, Ю, ЮЗ, З, СЗ) = индексы 0-7 и рисуем stepped line.
// Y-ось подписана румбами, визуально нет скачков.
const COMPASS_LABELS = ["С", "СВ", "В", "ЮВ", "Ю", "ЮЗ", "З", "СЗ"];

// Конвертация градусов в индекс румба (0-7).
// 0° = С, 45° = СВ, 90° = В, и т.д. Округление до ближайшего кратного 45°.
function windDirToCompass(deg: number): number {
  if (Number.isNaN(deg)) return -1;
  const normalized = ((deg % 360) + 360) % 360;
  // Округляем до ближайшего румба: 22.5, 67.5, 112.5, ... — границы
  const idx = Math.round(normalized / 45) % 8;
  return idx;
}

function WindDirCard({
  q, days,
}: {
  q: ReturnType<typeof useQuery<ArchiveWeatherDTO>>;
  days: number;
}) {
  const step = getChartStep(days);
  const chartData = (q.data?.hours ?? [])
    .filter((_, i) => i % step === 0)
    .map(h => ({
      time: h.time.slice(5, 16).replace("T", " "),
      // Конвертируем градусы → индекс румба (0-7). null/NaN → null (разрыв линии).
      dir: h.windDir != null && !Number.isNaN(h.windDir) ? windDirToCompass(h.windDir) : null,
      deg: h.windDir,  // сохраняем оригинальные градусы для tooltip
    }));
  const nowTimeStr = getNowTimeStr();
  const hasNowLine = chartData.some(d => d.time === nowTimeStr);

  // Текущее направление — ищем точку РОВНО в текущее время (где красная пунктирная
  // линия). Archive API отдаёт данные за весь день, включая будущие часы (прогноз
  // ECMWF IFS) — поэтому последний элемент массива может быть из «будущего»,
  // а нам нужно значение именно в текущий момент.
  // Если точного совпадения нет (из-за шага выборки step) — берём ближайшую
  // точку ДО текущего времени (не после).
  const currentDir = (() => {
    // 1. Точное совпадение с текущим часом
    const nowPoint = chartData.find(d => d.time === nowTimeStr);
    if (nowPoint) {
      const dir = nowPoint.dir;
      if (dir != null && dir >= 0) {
        return { idx: dir, deg: nowPoint.deg as number };
      }
    }
    // 2. Ближайшая точка в прошлом (chartData отсортирован по времени возрастания)
    for (let i = chartData.length - 1; i >= 0; i--) {
      if (chartData[i].time > nowTimeStr) continue;  // пропускаем «будущее»
      const dir = chartData[i].dir;
      if (dir != null && dir >= 0) {
        return { idx: dir, deg: chartData[i].deg as number };
      }
    }
    return null;
  })();

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Wind className="h-5 w-5 text-secondary" /> Направление ветра
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {q.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : q.isError ? (
          <EmptyState title="Ошибка загрузки" description={(q.error as Error)?.message} />
        ) : !q.data || chartData.length === 0 ? (
          <EmptyState title="Нет данных" />
        ) : (
          <>
          <div className="h-32 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" opacity={0.4} />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                  tickFormatter={(v: string) => v.slice(5, 10)}
                  interval="preserveStartEnd"
                  minTickGap={20}
                />
                <YAxis
                  // 8 румбов: 0=С, 7=СЗ. Domain [0, 7], ticks на каждом румбе.
                  // width=40 — чтобы двухбуквенные кириллические румбы (ЮВ, ЮЗ, СЗ, СВ)
                  // не обрезались слева (особенно буква «Ю» с её левым вертикальным штрихом).
                  domain={[0, 7]}
                  ticks={[0, 1, 2, 3, 4, 5, 6, 7]}
                  tickFormatter={(v: number) => COMPASS_LABELS[v] ?? ""}
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  tickLine={false}
                  axisLine={false}
                  width={40}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--card)", border: "1px solid var(--border)",
                    borderRadius: 8, fontSize: 11,
                  }}
                  // Показываем в tooltip компасный румб + точные градусы
                  formatter={(_v: unknown, _name: string, item: { payload?: { dir?: number | null; deg?: number | null } }) => {
                    const dir = item?.payload?.dir;
                    const deg = item?.payload?.deg;
                    if (dir == null || dir < 0 || deg == null) return ["—", "Направление"];
                    return [`${COMPASS_LABELS[dir]} (${Math.round(deg)}°)`, "Направление"];
                  }}
                  labelFormatter={(v: string) => v}
                />
                {hasNowLine && (
                  <ReferenceLine x={nowTimeStr} stroke="#ef4444" strokeWidth={1.5} strokeDasharray="4 2" />
                )}
                <Line
                  type="stepAfter"
                  dataKey="dir"
                  stroke="#5b8c5a"
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="text-[10px] text-muted-foreground mt-1 flex items-center justify-end">
            {currentDir && (
              <span>
                тек: {COMPASS_LABELS[currentDir.idx]} ({Math.round(currentDir.deg)}°)
              </span>
            )}
          </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// =================== Карточка осадков ===================
function PrecipitationCard({
  q, days: _days,
}: {
  q: ReturnType<typeof useQuery<ArchiveWeatherDTO>>;
  days: number;
}) {
  // Сумма осадков по дням (аггрегация)
  const dailyData: { date: string; precip: number }[] = [];
  const hours = q.data?.hours ?? [];
  for (const h of hours) {
    const date = h.time.slice(0, 10);
    const existing = dailyData.find(d => d.date === date);
    if (existing) {
      existing.precip += h.precipitation;
    } else {
      dailyData.push({ date, precip: h.precipitation });
    }
  }
  const chartData = dailyData.map(d => ({
    time: d.date.slice(5),  // "MM-DD"
    precip: Math.round(d.precip * 10) / 10,
  }));

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <CloudRain className="h-5 w-5 text-secondary" /> Осадки по дням (мм)
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {q.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : q.isError ? (
          <EmptyState title="Ошибка загрузки" description={(q.error as Error)?.message} />
        ) : !q.data || chartData.length === 0 ? (
          <EmptyState title="Нет данных" />
        ) : (
          <div className="h-32 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" opacity={0.4} />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                  interval="preserveStartEnd"
                  minTickGap={15}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  tickFormatter={(v: number) => `${v}`}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--card)", border: "1px solid var(--border)",
                    borderRadius: 8, fontSize: 11,
                  }}
                  formatter={(v: number) => [`${v} мм`, "Осадки"]}
                />
                <Line
                  type="monotone"
                  dataKey="precip"
                  stroke="#3b82f6"
                  strokeWidth={1.5}
                  dot={{ r: 2 }}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// =================== Карточка SST заливов ===================
function SSTCard({
  q, days, onDaysChange,
}: {
  q: ReturnType<typeof useQuery<ArchiveKrasnoperkaDTO>>;
  days: number;
  onDaysChange: (d: number) => void;
}) {
  // Один график на оба залива. Данные — почасовые, аггрегируем до 1 точки в 6 часов.
  // Если у заливов разная длина массива sst — берём общее время.
  const bays = q.data?.bays ?? [];
  const allTimes = bays.length > 0 && bays[0].sst.length > 0
    ? bays[0].sst.map(s => s.time)
    : [];
  const chartData: { time: string; amur: number | null; ussur: number | null }[] = [];
  for (let i = 0; i < allTimes.length; i += 6) {
    if (!allTimes[i]) continue;
    const t = allTimes[i].slice(5, 16).replace("T", " ");
    const amur = bays[0]?.sst[i]?.sst ?? null;
    const ussur = bays[1]?.sst[i]?.sst ?? null;
    chartData.push({ time: t, amur, ussur });
  }

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2 justify-between">
          <span className="flex items-center gap-2">
            <Waves className="h-5 w-5 text-primary" />
            SST заливов — краснопёрка
          </span>
          <PeriodSwitcher options={SST_PERIOD_OPTIONS} value={days} onChange={onDaysChange} />
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        {q.isLoading ? (
          <Skeleton className="h-72 w-full" />
        ) : q.isError ? (
          <EmptyState title="Ошибка загрузки SST" description={(q.error as Error)?.message} />
        ) : !q.data || bays.length === 0 ? (
          <EmptyState title="Нет данных SST" />
        ) : (
          <>
            {/* Сводка по каждому заливу */}
            <div className="grid grid-cols-2 gap-2">
              {bays.map(b => (
                <div key={b.name} className="rounded-lg border border-border bg-card p-2.5 text-xs space-y-1">
                  <div className="font-medium">{b.name}</div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Текущая:</span>
                    <span className="text-foreground font-medium tabular-nums">
                      {b.currentSst != null ? `${b.currentSst}°C` : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Мин/Макс:</span>
                    <span className="text-foreground tabular-nums">
                      {b.minSst != null && b.maxSst != null ? `${b.minSst}–${b.maxSst}°C` : "—"}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* График SST с порогами */}
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" opacity={0.4} />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
                    tickFormatter={(v: string) => v.slice(0, 5)}
                    interval="preserveStartEnd"
                    minTickGap={20}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    tickFormatter={(v: number) => `${v}°`}
                    domain={[0, 25]}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--card)", border: "1px solid var(--border)",
                      borderRadius: 8, fontSize: 11,
                    }}
                    formatter={(v: unknown) => v != null ? `${v}°C` : "—"}
                  />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  {/* Пороги краснопёрки */}
                  {SST_THRESHOLDS.map(t => (
                    <ReferenceLine
                      key={t.value}
                      y={t.value}
                      stroke={t.color}
                      strokeDasharray="3 3"
                      opacity={0.6}
                      label={{ value: t.label, fontSize: 8, fill: t.color, position: "insideTopLeft" }}
                    />
                  ))}
                  <Line
                    type="monotone"
                    dataKey="amur"
                    name="Амурский залив"
                    stroke="#dc2626"  // red
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                    activeDot={{ r: 4 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="ussur"
                    name="Уссурийский залив"
                    stroke="#5b8c5a"  // sage
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                    activeDot={{ r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="text-[10px] text-muted-foreground leading-snug space-y-1">
              <p>
                Пунктирные линии — пороги хода краснопёрки, отличаются по заливам
                (по реальным наблюдениям рыбака, не по науке — это эмпирика).
              </p>
              <p>
                <b>Амурский залив</b> (Смеринка, Раздольная): SST {">"}16°C —
                «Рано» (краснопёрка ещё в море). 15–16°C — «Начинается заход!»,
                возможно появление крупной краснопёрки. 15-9°C — «Пробуй — должна
                ловиться!», крупная краснопёрка ловится, в прилове карась. 9–7°C —
                «Спад активности». 7–4°C — «На ямах». ≤4°C — «Зимовка». ≤6°C —
                «Появляется шуга, забереги».
              </p>
              <p>
                <b>Уссурийский залив</b> (Артемовка, Шкотовка): SST {">"}6°C —
                «Пока хода нет». SST ≤6°C — «Начинается заход» в Артемовку/Шкотовку.
                ≤5°C — «Появляется шуга, забереги».
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// =================== Переключатель периода ===================
function PeriodSwitcher({
  options, value, onChange,
}: {
  options: { days: number; label: string }[];
  value: number;
  onChange: (d: number) => void;
}) {
  return (
    <div className="flex gap-1 flex-wrap">
      {options.map(o => (
        <Button
          key={o.days}
          variant={value === o.days ? "default" : "outline"}
          size="sm"
          className="h-7 px-2 text-[10px]"
          onClick={() => onChange(o.days)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}
