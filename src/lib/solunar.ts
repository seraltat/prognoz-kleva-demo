// Solunar Theory — расчёт Major/Minor periods по теории John Alden Knight (1926).
//
// Теория (упрощённо):
//   - Major period (пик активности рыбы, 2 часа): вокруг Upper Moon Transit
//     (луна в зените) и Lower Moon Transit (луна в надире). Длительность 1 час
//     до + 1 час после транзита.
//   - Minor period (средняя активность, 1 час): вокруг moonrise и moonset.
//     Длительность 30 мин до + 30 мин после.
//
// Расчёт moon transit:
//   - Upper transit (луна в зените) = midpoint между moonrise и moonset того же дня
//     (т.е. когда луна находится в верхней части своей траектории)
//   - Lower transit (луна в надире) = midpoint между moonset и следующим moonrise
//     (т.е. когда луна под горизонтом в нижней части траектории)
//
// ВАЖНО: исследования (напр. "Popular solunar tables fail to predict fishing success
// in North American recreational freshwater trout fisheries", 2023) показали слабую
// корреляцию solunar periods с реальным клёвом пресноводных рыб. Это статистическая
// теория, работает не всегда. Использовать как ориентир, не как гарантию.
//
// На основе данных Open-Meteo (moonrises/moonsets массивы), которые приходят
// в ForecastResponse как (string | null)[] — null когда событие не происходит в этот день.

export interface SolunarPeriod {
  startTime: string;  // локальное ISO "2026-10-27T04:30"
  endTime: string;    // локальное ISO "2026-10-27T06:30"
  startMin: number;   // минуты от начала дня (0-1439)
  endMin: number;
  type: "major" | "minor";
  label: string;      // "Major period (луна в зените)"
  transitTime?: string; // время транзита (для major), или moonrise/moonset (для minor)
}

// Парсим локальное ISO "2026-10-27T04:30" → минуты от начала дня (0-1439)
function isoToMinutes(iso: string): number {
  // Формат "YYYY-MM-DDTHH:MM"
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(iso);
  if (!m) return 0;
  const hours = parseInt(m[4], 10);
  const minutes = parseInt(m[5], 10);
  return hours * 60 + minutes;
}

// Сложение минут к локальному ISO "2026-10-27T04:30" + 60 мин → "2026-10-27T05:30"
function addMinutesToIso(iso: string, deltaMin: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(iso);
  if (!m) return iso;
  const date = m[1] + "-" + m[2] + "-" + m[3];
  const minutes = isoToMinutes(iso) + deltaMin;
  // Нормализуем — если минуты выходят за 0-1439, переходим на следующий/предыдущий день
  let finalMinutes = minutes;
  let dateObj = new Date(date + "T00:00:00Z");
  while (finalMinutes < 0) {
    finalMinutes += 1440;
    dateObj = new Date(dateObj.getTime() - 86400000);
  }
  while (finalMinutes >= 1440) {
    finalMinutes -= 1440;
    dateObj = new Date(dateObj.getTime() + 86400000);
  }
  const h = Math.floor(finalMinutes / 60);
  const min = finalMinutes % 60;
  const newDate = dateObj.toISOString().slice(0, 10);
  return `${newDate}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// Midpoint между двумя локальными ISO — возвращает локальное ISO
function midpointIso(iso1: string, iso2: string): string {
  const m1 = isoToMinutes(iso1);
  const m2 = isoToMinutes(iso2);
  // Если m2 < m1 — значит iso2 на следующий день (или позже), добавляем 1440
  let midMin: number;
  if (m2 >= m1) {
    midMin = Math.floor((m1 + m2) / 2);
  } else {
    // iso2 — на следующий день, видимо
    midMin = Math.floor((m1 + m2 + 1440) / 2);
    if (midMin >= 1440) midMin -= 1440;
  }
  const h = Math.floor(midMin / 60);
  const min = midMin % 60;
  // Используем дату iso1 (если midpoint переходит через полночь — добавим 1 день)
  const m = /^(\d{4})-(\d{2})-(\d{2})T/.exec(iso1);
  const date = m ? m[1] + "-" + m[2] + "-" + m[3] : "2026-01-01";
  let dateObj = new Date(date + "T00:00:00Z");
  if (m2 < m1 && midMin < m1) {
    // midpoint переходит на следующий день
    dateObj = new Date(dateObj.getTime() + 86400000);
  }
  const newDate = dateObj.toISOString().slice(0, 10);
  return `${newDate}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Рассчитывает solunar periods для конкретного дня.
 *
 * @param moonrises — массив локальных ISO для всех дней прогноза (parallel to daily.time)
 * @param moonsets — то же для moonsets
 * @param dayIdx — индекс дня (0-based), для которого считаем periods
 * @returns массив SolunarPeriod (до 4 — 2 major + 2 minor)
 */
export function calcSolunarPeriods(
  moonrises: (string | null)[],
  moonsets: (string | null)[],
  dayIdx: number,
): SolunarPeriod[] {
  const periods: SolunarPeriod[] = [];

  const moonrise = moonrises[dayIdx];    // локальное ISO или null
  const moonset = moonsets[dayIdx];
  const nextMoonrise = moonrises[dayIdx + 1] ?? null; // для расчёта lower transit

  // Minor period 1: вокруг moonrise (если есть)
  if (moonrise) {
    const start = addMinutesToIso(moonrise, -30);
    const end = addMinutesToIso(moonrise, 30);
    periods.push({
      startTime: start,
      endTime: end,
      startMin: isoToMinutes(start),
      endMin: isoToMinutes(end),
      type: "minor",
      label: "Minor period (moonrise)",
      transitTime: moonrise,
    });
  }

  // Minor period 2: вокруг moonset (если есть)
  if (moonset) {
    const start = addMinutesToIso(moonset, -30);
    const end = addMinutesToIso(moonset, 30);
    periods.push({
      startTime: start,
      endTime: end,
      startMin: isoToMinutes(start),
      endMin: isoToMinutes(end),
      type: "minor",
      label: "Minor period (moonset)",
      transitTime: moonset,
    });
  }

  // Major period 1: вокруг upper transit (midpoint moonrise → moonset, того же дня)
  // Upper transit — луна в зените (наивысшая точка траектории над горизонтом)
  if (moonrise && moonset) {
    // Проверяем, что moonset после moonrise в этом же дне
    const riseMin = isoToMinutes(moonrise);
    const setMin = isoToMinutes(moonset);
    if (setMin > riseMin) {
      const transit = midpointIso(moonrise, moonset);
      const start = addMinutesToIso(transit, -60);
      const end = addMinutesToIso(transit, 60);
      periods.push({
        startTime: start,
        endTime: end,
        startMin: isoToMinutes(start),
        endMin: isoToMinutes(end),
        type: "major",
        label: "Major period (луна в зените)",
        transitTime: transit,
      });
    }
    // Если moonset < moonrise — луна уже была в зените до moonrise этого дня,
    // пропускаем major period 1 (не считается)
  }

  // Major period 2: вокруг lower transit (midpoint moonset → следующего moonrise)
  // Lower transit — луна в надире (наинизшая точка под горизонтом)
  if (moonset && nextMoonrise) {
    const transit = midpointIso(moonset, nextMoonrise);
    const start = addMinutesToIso(transit, -60);
    const end = addMinutesToIso(transit, 60);
    periods.push({
      startTime: start,
      endTime: end,
      startMin: isoToMinutes(start),
      endMin: isoToMinutes(end),
      type: "major",
      label: "Major period (луна в надире)",
      transitTime: transit,
    });
  }

  // Сортируем по startTime (по startMin)
  periods.sort((a, b) => a.startMin - b.startMin);
  return periods;
}

/**
 * Проверяет, попадает ли текущее время (в минутах от начала дня) в какой-то period.
 */
export function findActivePeriod(
  periods: SolunarPeriod[],
  currentMin: number,
): SolunarPeriod | null {
  for (const p of periods) {
    // Проверяем как в пределах дня, так и через полночь
    if (p.startMin <= p.endMin) {
      if (currentMin >= p.startMin && currentMin <= p.endMin) return p;
    } else {
      // period переходит через полночь
      if (currentMin >= p.startMin || currentMin <= p.endMin) return p;
    }
  }
  return null;
}

/**
 * Человек-читаемая метка интенсивности для period.
 */
export function periodIntensity(period: SolunarPeriod): string {
  return period.type === "major" ? "отличное время" : "хорошее время";
}
