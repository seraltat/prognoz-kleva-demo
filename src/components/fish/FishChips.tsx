"use client";

import { Fish } from "lucide-react";
import { SPECIES_COLORS, SPECIES_LABELS, ALL_SPECIES, type Species } from "@/lib/species";
import { biteLabel, type SeasonInfo } from "@/lib/forecast";
import { cn } from "@/lib/utils";

interface FishChipsProps {
  scores: Record<Species, number>;
  seasonStatus?: Record<Species, SeasonInfo>;
  enabledSpecies?: Species[];
  target?: Species;
  onSelect?: (s: Species) => void;
  size?: "sm" | "md";
  // Показывать 5-ю ячейку «Краснопёрка» с подсказкой про отдельный прогноз хода.
  // По умолчанию false — чип скрыт. Включаем только на Главной (там нет отдельной
  // кнопки краснопёрки). Во вкладке «Прогноз» и «Корректировка» отдельная кнопка
  // уже есть сверху — дублировать чипом в сетке не нужно.
  showKrasnoperkaHint?: boolean;
}

export function FishChips({ scores, seasonStatus, enabledSpecies = ALL_SPECIES, target, onSelect, size = "md", showKrasnoperkaHint = false }: FishChipsProps) {
  // Show only species enabled for the current spot (enabledSpecies comes from API route).
  // For spots where краснопёрка doesn't live (не Раздольная/Артемовка), it's excluded
  // from enabledSpecies → chip is hidden entirely (not just greyed out).
  const visible = ALL_SPECIES.filter((sp) => enabledSpecies.includes(sp));
  const circleSize = size === "sm" ? 28 : 32;
  const iconSize = size === "sm" ? "h-3 w-3" : "h-4 w-4";
  const minH = size === "sm" ? "min-h-10" : "min-h-12";

  return (
    <div className="grid grid-cols-2 gap-2 w-full">
      {visible.map((sp) => {
        const score = scores[sp] ?? 0;
        const color = SPECIES_COLORS[sp];
        const enabled = enabledSpecies.includes(sp);
        const isTarget = target === sp;
        const seasonInfo = seasonStatus?.[sp];
        const showSeasonLabel =
          seasonInfo &&
          (seasonInfo.status === "off_season" || seasonInfo.status === "spawning");
        return (
          <button
            key={sp}
            type="button"
            disabled={!enabled || !onSelect}
            onClick={() => onSelect?.(sp)}
            className={cn(
              "flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition",
              minH,
              isTarget ? "border-primary ring-2 ring-primary/30" : "border-border",
              !enabled && "opacity-40",
              onSelect && enabled ? "hover:bg-muted/60" : ""
            )}
            style={isTarget ? { borderColor: color } : undefined}
          >
            <span
              className="inline-flex items-center justify-center rounded-full font-bold text-white tabular-nums"
              style={{
                background: color,
                width: circleSize,
                height: circleSize,
                fontSize: size === "sm" ? 11 : 12,
              }}
            >
              {Math.round(score)}
            </span>
            <div className="flex flex-col">
              <span className="text-sm font-medium leading-tight">{SPECIES_LABELS[sp]}</span>
              <span className="text-[10px] text-muted-foreground leading-tight">
                {showSeasonLabel ? seasonInfo!.label : biteLabel(score)}
              </span>
            </div>
          </button>
        );
      })}

      {/* Краснопёрка — отдельный прогноз (не считается в per-spot прогнозе,
          её ход зависит от SST заливов). Показываем как 5-ю ячейку в сетке,
          того же размера что и остальные. Кнопка не кликабельная —
          информирует, что прогноз хода доступен красной иконкой рыбы
          в правом верхнем углу вкладки «Прогноз».
          Только на Главной — showKrasnoperkaHint=true. В Прогнозе и
          Корректировке отдельная кнопка краснопёрки уже есть сверху —
          тут чип не нужен, иначе дублирование. */}
      {showKrasnoperkaHint && (
        <button
          type="button"
          disabled
          className={cn(
            "flex items-center gap-2 rounded-xl border border-red-300/50 bg-red-50 dark:bg-red-950/20 px-3 py-2 text-left cursor-not-allowed",
            minH
          )}
          title="Краснопёрка — полупроходная рыба. Прогноз хода зависит от SST заливов, не от конкретного места. Откройте вкладку «Прогноз» и нажмите красную иконку рыбы в правом верхнем углу."
        >
          {/* Белый кружок с красной иконкой рыбы — та же «милая красная рыбка»,
              что и в кнопке во вкладке «Прогноз». */}
          <span
            className="inline-flex items-center justify-center rounded-full bg-white dark:bg-white shrink-0 border border-red-200"
            style={{ width: circleSize, height: circleSize }}
          >
            <Fish className={cn(iconSize, "text-red-600")} />
          </span>
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-medium leading-tight text-red-700 dark:text-red-300">
              Краснопёрка
            </span>
            <span className="text-[10px] text-muted-foreground leading-tight flex items-center gap-0.5 flex-wrap">
              см. иконку
              <Fish className={cn(iconSize, "text-red-600 inline")} />
              вкладки «Прогноз»
            </span>
          </div>
        </button>
      )}
    </div>
  );
}
