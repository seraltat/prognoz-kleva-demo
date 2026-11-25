// Рыболовные часы по видам рыб — используется в HomeTab ("Лучшее время
// сегодня") и ForecastTab (фильтрация почасового списка).
//
// Для карася функция СЕЗОНОЗАВИСИМАЯ — окна клёва карася зависят от месяца
// и температуры воды (по статьям рыболовного сообщества):
//   - Зима (дек-фев): 11-15 ч (оттепель, стабильный мороз до -5°C, пасмурно)
//   - Ранняя весна (март): 11-15 ч (ещё спячка, ювелирные приманки)
//   - Активная весна (апрель-май): 10-17 ч (солнце прогрело воду, преднерестовый жор)
//   - Нерест (май-июль, вода 15-20°C): не клюёт — статусы в ScoreBreakdownDialog
//   - Лето нормальное (18-25°C): 4-9 + 17-22 (утро, вечер, ночь для крупных)
//   - Жара (> 25°C): только 4-8 утра (кислород падает, карась вялый)
//   - Осень (сен-ноя): 12-17 (сен), 11-15 (окт, полдень), 10-14 (ноя, узкое окно)
//
// Для сазана, сома, щуки — статичные окна (пока не было объёма данных для
// сезонозависимых правил; можно расширить позже).
//
// Для краснопёрки возвращаем true на все часы — её per-spot прогноз не
// считается (ход зависит от SST заливов), и фильтрация по часам не имеет
// смысла. Прогноз хода открывается отдельной кнопкой во вкладке "Прогноз".

import type { Species } from "./species";

export interface FishingContext {
  month?: number;     // 1-12
  waterTemp?: number; // °C
}

// Получить массив диапазонов [startHour, endHour] включительно для карася
// с учётом сезона и температуры воды (по статьям 1+2).
function fishingRangesKaras(month: number, waterTemp: number | undefined): Array<[number, number]> {
  // Зима (декабрь-февраль)
  if (month === 12 || month === 1 || month === 2) {
    if (waterTemp != null && waterTemp < 4) {
      // Глухозимье — карась не активен
      return [];
    }
    // По первому льду / зимняя спячка — пик 11-15, по первому льду утром
    if (month === 12 && waterTemp != null && waterTemp >= 4 && waterTemp <= 10) {
      // По первому льду: утром активнее (7-11) + обед (11-15)
      return [[7, 15]];
    }
    return [[11, 15]];
  }

  // Весна
  if (month === 3) {
    // Ранняя весна, спячка, вода холодная
    return [[11, 15]];
  }
  if (month === 4) {
    // Активный преднерестовый жор — солнце прогрело воду
    return [[10, 17]];
  }
  if (month === 5) {
    // Май — нерест при 15-20°C (не клюёт), иначе посленерестовый жор
    if (waterTemp != null && waterTemp >= 15 && waterTemp < 20) {
      return []; // нерест
    }
    // До или после нереста — утренне-вечернее + дневное окно
    return [[4, 9], [10, 17], [17, 22]];
  }

  // Лето (июнь-август)
  if (month === 6 || month === 7 || month === 8) {
    if (waterTemp != null && waterTemp > 25) {
      // Жара — кислород падает, только раннее утро
      return [[4, 8]];
    }
    // Нормальное лето
    return [[4, 9], [17, 22]];
  }

  // Осень
  if (month === 9) {
    // Начало осени — ещё летние повадки, но обеденно-вечернее окно
    return [[12, 17]];
  }
  if (month === 10) {
    // Октябрь — пик в полдень
    return [[11, 15]];
  }
  if (month === 11) {
    // Ноябрь — узкое окно, не раньше 10
    return [[10, 14]];
  }

  // Fallback — общие окна
  return [[4, 9], [17, 22]];
}

// Базовые (статичные) окна для остальных видов — без учёта сезона.
function fishingRangesStatic(species: Exclude<Species, "карась">): Array<[number, number]> {
  switch (species) {
    case "сазан":
      return [[4, 10], [16, 22]];
    case "сом":
      // night + dusk/dawn: 19-06
      return [[19, 23], [0, 6]];
    case "щука":
      return [[4, 10], [16, 22]];
    case "краснопёрка":
      // Не считается в per-spot прогнозе — все часы
      return [[0, 23]];
    default:
      return [];
  }
}

// Проверить, попадает ли час в рыболовное окно.
// Если передан context (month/waterTemp) — для карася используются сезонозависимые окна.
// Если context не передан — используются статичные базовые окна (для карася 4-9 + 17-22).
export function isFishingHour(species: Species, hour: number, context?: FishingContext): boolean {
  if (species === "карась" && context?.month) {
    const ranges = fishingRangesKaras(context.month, context.waterTemp);
    return ranges.some(([s, e]) => hour >= s && hour <= e);
  }
  // Статичные окна (для не-карася или когда context не передан)
  if (species === "карась") {
    return (hour >= 4 && hour <= 9) || (hour >= 17 && hour <= 22);
  }
  return fishingRangesStatic(species as Exclude<Species, "карась">).some(([s, e]) => hour >= s && hour <= e);
}

// Человекочитаемая подпись окон клёва.
// С context — для карася возвращает сезонозависимое описание.
// Без context — общие окна.
export function fishingHoursLabel(species: Species, context?: FishingContext): string {
  if (species === "карась" && context?.month) {
    const ranges = fishingRangesKaras(context.month, context.waterTemp);
    if (ranges.length === 0) {
      return "нет окон (нерест/глухозимье)";
    }
    return ranges.map(([s, e]) => e === 23 && s === 0 ? "круглосуточно" : `${s}-${e}`).join(", ");
  }
  switch (species) {
    case "карась":
      return "4-9, 17-22";
    case "сазан":
      return "4-10, 16-22";
    case "сом":
      return "19-6 (ночь)";
    case "щука":
      return "4-10, 16-22";
    case "краснопёрка":
      return "все часы (ход зависит от SST)";
    default:
      return "—";
  }
}

// Описание сезона для карася — используется в подсказке HomeTab.
export function seasonLabelKaras(month: number, waterTemp: number | undefined): string {
  if (month === 12 || month === 1 || month === 2) {
    if (waterTemp != null && waterTemp < 4) return "глухозимье";
    return "зимняя спячка";
  }
  if (month === 3) return "ранняя весна (спячка)";
  if (month === 4) return "весенний жор";
  if (month === 5) {
    if (waterTemp != null && waterTemp >= 15 && waterTemp < 20) return "нерест";
    return "пред/посленерестовый период";
  }
  if (month >= 6 && month <= 8) {
    if (waterTemp != null && waterTemp > 25) return "жара";
    return "лето";
  }
  if (month === 9) return "начало осени";
  if (month === 10) return "осенний жор";
  if (month === 11) {
    if (waterTemp != null && waterTemp < 4) return "зимняя спячка";
    return "конец осени (скоро спячка)";
  }
  return "—";
}
