"use client";

import { useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SPECIES_LABELS, type Species } from "@/lib/species";
import type { FishWeights, HourInput, PressureTrend, SeasonInfo } from "@/lib/forecast";
import {
  biteColor,
  biteLabel,
  cloudCoverScore,
  getSeasonStatus,
  moonPhaseScore,
  pressureTrend,
  pressureTrendScore,
  pressureValueScore,
  seasonModifier,
  timeOfDayScore,
  waterTempScore,
  windDirScore,
  windDirFullLabel,
  windSpeedScore,
} from "@/lib/forecast";
import type { ForecastHour } from "@/lib/types";
import { AlertTriangle, Thermometer, Fish } from "lucide-react";

// Re-export for callers that need to construct HourInput.
export type { HourInput };

interface ScoreBreakdownDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  hour: ForecastHour | null;
  species: Species;
  weights: FishWeights;
  // Optional header label, e.g. "12 Окт, 14:00 — Карась" or "Сегодня 14:00".
  headerLabel?: string;
  // Optional override for season info; if omitted, computed from hour + species.
  seasonInfo?: SeasonInfo;
}

// Map internal factor keys → Russian factor names.
const FACTOR_NAMES: Record<string, string> = {
  waterTemp: "Температура воды",
  pressureTrend: "Тенденция давления",
  pressureValue: "Значение давления",
  windSpeed: "Скорость ветра",
  windDirection: "Направление ветра",
  timeOfDay: "Время суток",
  moonPhase: "Фаза луны",
  cloudCover: "Облачность",
};

// Convert ForecastHour → HourInput suitable for the scoring helpers.
function hourToInput(hour: ForecastHour): HourInput {
  const trend: PressureTrend = pressureTrend(hour.pressureTrend).trend;
  // Local month (1-12) from hour.time — "YYYY-MM-DDTHH:MM" parsed as UTC.
  const month = new Date(hour.time + ":00Z").getUTCMonth() + 1;
  return {
    airTemp: hour.airTemp,
    waterTemp: hour.waterTemp,
    windSpeed: hour.windSpeed,
    windDir: hour.windDir,
    pressureMmHg: hour.pressure,
    pressureTrend: trend,
    precipitation: hour.precipitation,
    cloudCover: hour.cloudCover,
    weatherCode: hour.weatherCode,
    minutesFromSunEvent: 0, // not stored on hour; recomputed from time-of-day sub-score itself if needed
    isNight: hour.isNight,
    moonPhaseValue: hour.moonPhase,
    lunarDay: hour.lunarDay,
    month,
  };
}

interface FishingTips {
  depth: string;       // где искать (глубина/мелководье)
  bait: string;         // рекомендуемые насадки
  timeOfDay: string;   // лучшее время суток
  gear: string;         // снасти
  note?: string;       // дополнительные нюансы
  // Расширение по статьям рыболовного сообщества:
  waterBodyType?: string;  // типы водоёмов и поведение карася в них (по статье 2)
  feeding?: string;        // прикормка и тактика прикармливания (по статье 1)
  tactic?: string;         // проводка и тактика ловли (по статье 1)
  weather?: string;        // погодные условия, при которых клюёт лучше
  competition?: string;   // конкуренция с другими видами и как это влияет
}

// Рекомендации по лову на основе статей о карасе (для других видов — пусто).
// Используется в диалоге "Почему?" — помогает рыбаку понять не только оценку,
// но и КАК ловить в текущих условиях.
//
// Расширено по двум статьям рыболовного сообщества:
//   Статья 1 — сезонная (повадки, насадки, прикормка, проводка)
//   Статья 2 — типы водоёмов и время суток (11 правил)
function getFishingTips(species: Species, hour: ForecastHour): FishingTips | null {
  if (species === "карась") {
    return getKarasTips(hour);
  }
  if (species === "щука") {
    return getSchukaTips(hour);
  }
  return null;
}

// === Щука — сезонные рекомендации по статье «Календарь клёва щуки» ===
function getSchukaTips(hour: ForecastHour): FishingTips {
  const wt = hour.waterTemp;
  const month = new Date(hour.time + ":00Z").getUTCMonth() + 1;
  const isNight = hour.isNight;

  // === ЗИМА (декабрь-февраль) — подо льдом ===
  if (month === 12 || month === 1 || month === 2) {
    // По первому льду (декабрь) — щука ещё активна
    if (month === 12 && wt >= 2) {
      return {
        depth: "Прибрежные мели с остатками растительности, бровки, коряжники на глубине 2-4 м",
        bait: "Жерлицы с живцом (плотва, окунёк), вертикальные блесны, балансиры",
        timeOfDay: "Утро и предвечерье — активнее. День — терпимо",
        gear: "Жерлицы (поставушки), зимний спиннинг с блеснением",
        note: "По первому льду щука активна, адаптируется. Осторожно ставьте жерлицы вдоль камыша",
        weather: "Пасмурные дни со снежком, стабильный небольшой мороз. Оттепели — лучший клёв",
      };
    }
    // Глухозимье (январь-февраль) — самое трудное время
    return {
      depth: "Глубокие ямы, выходы из них, участки у подводных ключей, ниже плотин (кислород!)",
      bait: "Жерлицы с живцом на глубине. Блеснение — очень медленная игра с долгими паузами",
      timeOfDay: "Утро и предвечерье. Днём — пассивна",
      gear: "Жерлицы на глубине, зимнее блеснение",
      note: "Глухозимье — кислорода мало, щука пассивна. Ищите места с лучшим кислородом — у впадения незамерзших ручьёв",
      weather: "Оттепели, пасмурные дни со снежком. Ясные морозы — худший вариант",
    };
  }

  // === ВЕСНА (март-май) ===
  // Март — лёд сошёл, холодная вода, пробуждение
  if (month === 3) {
    return {
      depth: "Устья ручьёв (кислород!), солнечные отмели 0.5-1.5 м, прибрежные коряги, затопленные кусты",
      bait: "Небольшие воблеры-минноу (вялая игра), силикон на лёгких джиг-головках, узкие колебалки",
      timeOfDay: "День — солнце прогревает мель. Утро/вечер — слабее",
      gear: "Спиннинг. Медленная, придонная проводка",
      note: "Изголодавшаяся за зиму щука осторожно выходит на прогретые мелководья. Медленная проводка — ключ",
      weather: "Солнечные безветренные дни. Стабильное давление обязательно",
    };
  }
  // Апрель-начало мая — преднерестовый жор (4-7°C)
  if ((month === 4 || month === 5) && wt >= 4 && wt < 7) {
    return {
      depth: "Мелководные заливы, заводи, старицы с прошлогодней травой. Бровки, свалы",
      bait: "Колебалки, шумные вертушки №3-5, виброхвосты/твистеры среднего размера, воблеры-кренки",
      timeOfDay: "Весь день, особенно солнечный полдень. Зори — пик",
      gear: "Спиннинг. Проводка от средней до быстрой",
      note: "Преднерестовый жор — главный пик весны! Стаи щуки жадно кормятся. Время трофеев",
      weather: "Солнечные дни, стабильное давление. Паводки мутьют — ищите чистые участки",
    };
  }
  // Нерест (7-12°C)
  if ((month === 4 || month === 5) && wt >= 7 && wt < 12) {
    return {
      depth: "Мелководье (15-35 см) — нерестилища в траве и у берега",
      bait: "—",
      timeOfDay: "—",
      gear: "—",
      note: "Нерестовый период. Клёв прекращён. Через 1-2 недели — посленерестовый жор. Соблюдайте нерестовые запреты!",
      weather: "—",
    };
  }
  // Посленерестовый жор (12-18°C)
  if ((month === 5 || month === 6) && wt >= 12 && wt < 18) {
    return {
      depth: "Границы камыша, свалы в глубину, затопленные кусты, коряжник на бровках",
      bait: "Колебалки, вертушки, виброхвосты, воблеры-кренки. Щука атакует ВСЁ!",
      timeOfDay: "Весь день. Зори — пик. Ночь — слабее (визуальный охотник)",
      gear: "Спиннинг. Проводка от средней до быстрой, агрессивная",
      note: "Посленерестовый жор — апофеоз весны! Голодная щука атакует всё. Лучшее время для спиннинга",
      weather: "Любая стабильная погода. Скачки давления — минус",
    };
  }
  // Конец мая — успокоение
  if (month === 5) {
    return {
      depth: "Летние квартиры: кромка травы, коряжники, бровки 2-4 м",
      bait: "Вертушки, воблеры-кренки и минноу, силикон",
      timeOfDay: "Зори — лучшие. День — избирательно",
      gear: "Спиннинг",
      note: "Жор стихает. Щука занимает летние посты. Клёв капризный к погоде",
      weather: "Стабильное давление. Пасмурные дни лучше солнечных",
    };
  }

  // === ЛЕТО (июнь-август) ===
  if (month === 6) {
    return {
      depth: "Кромка травы (камыш, кувшинки), коряжники, омуты, бровки 2-4 м",
      bait: "Вертушки, воблеры-кренки и минноу. Попперы/уокеры на зорях! Незацепляющийся силикон для травы",
      timeOfDay: isNight ? "Ночь — слабо (визуальный охотник)" : "Зори — пик. День — у травы",
      gear: "Спиннинг. Разнообразная проводка",
      note: "Июнь — активность ещё хорошая. Зори и пасмурные дни — лучшие",
      weather: "Пасмурные дни с ветерком. Солнце + штиль — худший вариант",
    };
  }
  // Июль-август — жара
  if (month === 7 || month === 8) {
    if (wt > 22) {
      return {
        depth: "Глубинные ямы, русловые бровки, свалы (крупная). Тень под мостами/деревьями. Устья притоков (кислород!). Окна в траве",
        bait: "Глубоководные воблеры (крэнки, дайверы), тяжёлый джиг (виброхвосты, слаги), дроп-шот. На мели — попперы, уокеры, лягушки",
        timeOfDay: isNight ? "Ночь — крупная щука выходит" : "Зори — пик. День — на глубине. В ненастье — оживляется",
        gear: "Спиннинг. Медленная проводка! Не бойтесь пауз — щука берёт «на подумай» или у дна",
        note: "Жара — кислород падает. Крупняк уходит на глубину, к ключам. Прохладные дни с дождиком — идеал",
        weather: "Прохладные дни с дождиком/ветерком — идеал. Солнце + штиль — худший вариант. Стабильное или плавно падающее давление",
      };
    }
    return {
      depth: "Кромка травы, коряжники, бровки 2-4 м. Окна в траве",
      bait: "Вертушки, воблеры, силикон. Попперы/уокеры на зорях",
      timeOfDay: isNight ? "Ночь — слабо" : "Зори — пик. День — у травы в пасмурную погоду",
      gear: "Спиннинг",
      note: "Щука активна на зорях и в ненастье. Прохладные дни — лучше жары",
      weather: "Прохладные дни с дождиком. Пасмурно часто лучше ясно",
    };
  }

  // === ОСЕНЬ (сентябрь-ноябрь) — золотая пора! ===
  if (month === 9) {
    return {
      depth: "Выходы из ям, бровки, островки травы, перекаты. Пока недалеко от летних стоянок",
      bait: "Колебалки, вертушки, минноу и кренки, силикон среднего калибра",
      timeOfDay: "Весь день. Солнечный полдень — особенно хорош",
      gear: "Спиннинг. Разнообразная проводка",
      note: "Вода остывает — щука чувствует зиму, начинает нагуливать жир. Клёв крепчает",
      weather: "Пасмурная, ветреная погода. Стабильно низкое или падающее давление — щука обожает",
    };
  }
  // Октябрь-ноябрь — осенний жор!
  return {
    depth: "Глубинные ямы, русловые бровки, свалы, устья притоков, поливы с неровным дном, коряжники на глубине",
    bait: "КРУПНЫЕ приманки! Большие колебалки (типа «Атом»), тяжёлый джиг (крупный силикон, поролон), глубоководные воблеры (дайверы), большие вертушки",
    timeOfDay: "Активна весь день, особенно в солнечный полдень. Осенью — день лучше зорьки",
    gear: "Спиннинг. Средняя/быстрая проводка у дна, агрессивная «ступенька»",
    note: "Осенний жор — апогей года! Щука сбивается в стаи, мигрирует к зимовальным ямам. Время трофеев!",
    weather: "Пасмурная, ветреная погода — часто лучший клёв именно в ненастье. Падающее давление — щука обожает",
  };
}

// === Карась — сезонные рекомендации ===
function getKarasTips(hour: ForecastHour): FishingTips | null {
  const wt = hour.waterTemp;
  const month = new Date(hour.time + ":00Z").getUTCMonth() + 1;
  const isNight = hour.isNight;

  const waterBodyTypeCommon =
    "Мелководный (≤1 м) с травой → сумеречная ловля (вечер/ночь/утро), карась у берега порой на 30 см. " +
    "Мелководный без травы → чем темнее, тем лучше и ближе к берегу. " +
    "Мелководный со щукой → днём карась в травке, на чистые места только с темнотой. " +
    "Глубокий без травы → круглосуточно, пик — раннее утро. " +
    "Глубокий с травой → днём в траве, на чистые места выходами (чаще в темноте). " +
    "Общее правило: ночью ближе к берегу, днём дальше от берега.";

  if (month === 12 || month === 1 || month === 2) {
    if (wt < 4) {
      // Глухозимье
      return {
        depth: "Глубокие ямы с ракушечным или глиняным дном, глубоко расположенный коряжник, зоны рядом с родниками, устья",
        bait: "Опарыш, червь",
        timeOfDay: "11-15 ч — единственное активное окно. В оттепель возможно и дольше",
        gear: "Донка, поплавочная удочка",
        note: "Глухозимье — карась едва активен. Прикормку лучше НЕ использовать совсем. " +
          "Яркое солнце пугает — пасмурно лучше. Стабильный небольшой мороз до -5°C — особенно хорош",
        waterBodyType: waterBodyTypeCommon,
        weather: "Пасмурно, стабильный мороз до -5°C, оттепель. Яркое солнце — минус",
      };
    }
    // По первому льду (декабрь) или зимняя спячка (январь-февраль)
    const isEarlyWinter = month === 12 && wt >= 4 && wt <= 10;
    return {
      depth: isEarlyWinter
        ? "Глубокие ямы с ракушечным дном, коряжник на глубине, устья, родники. По первому льду — глубина до 3 м, может выходить на мелководье"
        : "Глубокие ямы с ракушечным или глиняным дном, коряжник на глубине, устья, родники",
      bait: "Опарыш, червь",
      timeOfDay: isEarlyWinter
        ? "Утром активнее (7-11) + обед (11-15). По первому льду клюёт и в оттепель"
        : "11-15 ч, в оттепель",
      gear: isEarlyWinter
        ? "Зимняя удочка с боковым кивком + мормышка, или поплавочная зимняя"
        : "Зимняя удочка с боковым кивком или поплавочная",
      note: isEarlyWinter
        ? "По первому льду карась ещё активен на глубине до 3 м. В оттепель клюёт лучше. " +
          "Перед весной клев возвращается (конец февраля)"
        : "Зимняя спячка — карася не поймать, рыба на зимовальных ямах",
      waterBodyType: waterBodyTypeCommon,
      weather: "Оттепель, стабильный небольшой мороз до -5°C, пасмурно. Яркое солнце пугает",
    };
  }

  // Весна (март-май)
  if (month === 3) {
    // Ранняя весна — спячка
    return {
      depth: "Глубокие ямы с ракушечным/глиняным дном, коряжник, родники. Карась только отходит от спячки",
      bait: "Опарыш, червь",
      timeOfDay: "11-15 ч (как зимой), в оттепель и солнечные дни",
      gear: "Донка, поплавочная удочка",
      note: "Ранняя весна — карась в спячке, клюёт редко. Лучше дождаться апреля, когда вода прогреется",
      waterBodyType: waterBodyTypeCommon,
      weather: "Солнечные безветренные дни. Чем теплее вода — тем больше поклёвок",
    };
  }
  if (month === 4) {
    // Активный преднерестовый жор
    return {
      depth: "Мелководье: защищённые от ветра заводи и заливы, илистое/глиняное дно, " +
        "донные аномалии (ямы, бугры, коряги), границы растительности, отмели рядом с ямами, " +
        "участки с замедленным течением у впадения речушек и ручьёв",
      bait: "Опарыш, червь",
      timeOfDay: "10-17 ч (солнце успевает прогреть воду до нужных значений)",
      gear: "Донка, поплавочная удочка",
      note: "Пик весеннего жора — карась жадно питается перед нерестом, неприхотлив к насадкам. " +
        "Лучшее время для ловли карася в году",
      waterBodyType: waterBodyTypeCommon,
      weather: "Солнечные и безветренные дни без плотной облачности. " +
        "Идеально: воздух +15°C и более, чуть пониженное стабильное давление без скачков",
    };
  }
  if (month === 5) {
    if (wt >= 15 && wt < 20) {
      // Нерест — клев прекращён
      return {
        depth: "Мелководье (15-35 см) — нерестилища в траве и у берега. После нереста — уходит на глубину в затопленные кусты и коряжник",
        bait: "Опарыш, червь",
        timeOfDay: "—",
        gear: "Донка, поплавочная удочка",
        note: "Нерестовый период. Через 7-10 дней начнётся посленерестовый жор",
        waterBodyType: waterBodyTypeCommon,
        weather: "—",
      };
    }
    // Май, но вода ещё холодная или уже тёплая — переходный период
    if (wt < 15) {
      return {
        depth: "Мелководье у берега, отмели рядом с ямами, устья ручьёв. Карась выходит на прогретые участки",
        bait: "Опарыш, червь",
        timeOfDay: "10-17 ч (солнечные дни). Возможны утренние и вечерние выходы",
        gear: "Донка, поплавочная удочка",
        note: "Конец весеннего жора, вода ещё прогревается. Скоро нерест — ловите пока клюёт",
        waterBodyType: waterBodyTypeCommon,
        weather: "Солнечные безветренные дни. Стабильное давление",
      };
    }
    // Май, вода тёплая (>20°C) — уже посленерестовый жор
    return {
      depth: "Уходит чуть дальше на глубину, прячется в затопленных кустах и коряжнике. Бровки, свалы, устья",
      bait: "Опарыш, червь",
      timeOfDay: "4-8 утра (пик) + перед закатом. В жару — активнее ночью",
      gear: "Донка, поплавочная удочка",
      note: "Посленерестовый жор — пик активности! Карась голодный после нереста",
      waterBodyType: waterBodyTypeCommon,
      weather: "Стабильное чуть повышенное давление стимулирует клёв. " +
        "Ветер до 5 м/с — насыщает кислородом. Комфортно +18-24°C",
    };
  }

  // Лето (июнь-август)
  if (month >= 6 && month <= 8) {
    if (wt > 25) {
      // Жара — кислород падает
      return {
        depth: "Глубина, бровки, перепады глубин, верхняя бровка со стороны мелководья (в жару). " +
          "Ключи, родники, устья ручьёв — там кислород. Затопленные сооружения, илистые свалы",
        bait: "Опарыш, червь, перловка, кукуруза, макуха",
        timeOfDay: "4-8 утра (единственное активное окно). Перед закатом — слабее. " +
          "Ночью — крупные особи. Днём — карась вялый, прячется от жары",
        gear: "Донка, поплавочная удочка",
        note: "Жара — кислород падает. Карась меняет место 3-4 раза за день в поиске кислорода",
        waterBodyType: waterBodyTypeCommon,
        weather: "Пасмурная нежаркая погода — весь день (комфортно +18-24°C). " +
          "Ветер до 5 м/с — насыщает кислородом. Стабильное давление",
      };
    }
    // Нормальное лето (18-25°C)
    return {
      depth: isNight
        ? "Ближе к берегу, в камышах и рогозе, чистые «окна» в растительности. " +
          "Затопленные луга и поймы — тёплая вода, много червей и личинок"
        : "Глубина, перепады глубин, бровки, верхняя бровка со стороны мелководья. " +
          "Затопленные сооружения, коряги, деревья. Илистые и глинистые свалы. Устья ручьёв",
      bait: "Опарыш, червь, перловка, кукуруза, макуха",
      timeOfDay: "4-8 утра (пик), перед закатом (чуть слабее), ночь — крупные особи. " +
        "В пасмурную нежаркую — весь день",
      gear: "Донка, поплавочная удочка",
      note: "Летом карась становится «вегетарианцем». Меняет место 3-4 раза за день в поиске кислорода",
      waterBodyType: waterBodyTypeCommon,
      weather: "Пасмурная нежаркая — весь день (комфортно +18-24°C). " +
        "Ветер до 5 м/с — насыщает кислородом. " +
        "Стабильное чуть повышенное давление стимулирует клёв",
    };
  }

  // Осень (сен-ноя)
  if (month === 9) {
    // Начало осени — ещё летние повадки
    if (wt >= 12) {
      return {
        depth: "Бровки, перепады глубин, устья рек, затопленные сооружения. " +
          "Карась ещё по-летнему активен, но уже сбивается в стаи",
        bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
        timeOfDay: "12-17 ч (ближе к обеду, когда вода прогрета после холодной ночи). " +
          "После 17 поклёвки прекращаются",
        gear: "Донка, поплавочная удочка",
        note: "Тёплая осень — карась ещё по-летнему активен, начинает собираться в стаи",
        waterBodyType: waterBodyTypeCommon,
        weather: "Тёплые, пасмурные, безветренные дни без осадков. " +
          "Стабильное давление. Потепление после заморозков — всплеск активности",
      };
    }
    // Уже похолодало — осенний жор
    return {
      depth: "Бровки рядом со свалами на глубину, ямы с твёрдым дном, устья впадающих рек",
      bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
      timeOfDay: "12-16 ч (обед)",
      gear: "Донка, поплавочная удочка",
      note: "Осенний жор — карась активно кормится, накапливая жир к зиме. Стаи и глубина",
      waterBodyType: waterBodyTypeCommon,
      weather: "Тёплые, пасмурные, безветренные дни без осадков. " +
        "Стабильное атмосферное давление обязательно — карась прекращает клёв " +
        "за пару дней до циклона. Потепление после заморозков — всплеск",
    };
  }
  if (month === 10) {
    // Октябрь — пик в полдень
    if (wt < 4) {
      return {
        depth: "Глубокие ямы с твёрдым дном (глина, песок, ракушка). " +
          "Коряжник на глубине, устья, родники",
        bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
        timeOfDay: "11-15 ч, в тёплый день",
        gear: "Донка, поплавочная удочка",
        note: "Близко к спячке — клюёт редко, только в оттепель. " +
          "Избегать мелководья <1.5 м",
        waterBodyType: waterBodyTypeCommon,
        weather: "Оттепель, стабильный небольшой мороз до -5°C, пасмурно",
      };
    }
    if (wt < 8) {
      return {
        depth: "Бровки, ямы с твёрдым дном, устья впадающих рек, коряжник на глубине. " +
          "Избегать мелководья <1.5 м, гниющей растительности (мало кислорода), перепадов температур",
        bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
        timeOfDay: "11-16 ч, пик в обед",
        gear: "Донка, поплавочная удочка",
        note: "Сезон заканчивается — карась на глубине, но клюёт. " +
          "Сбивается в стаи, особенно крупные особи уходят глубже",
        waterBodyType: waterBodyTypeCommon,
        weather: "Тёплые, пасмурные, безветренные дни. Стабильное давление обязательно. " +
          "Карась чувствителен к давлению — прекращает клёв за пару дней до циклона. " +
          "Потепление после заморозков — всплеск активности",
      };
    }
    // Октябрь, вода 8-12°C — осенний жор
    return {
      depth: "Бровки рядом со свалами на глубину, ямы с твёрдым дном, устья впадающих рек. " +
        "Заводи возле плотин и дамб. Коряжник на глубине. Избегать мелководья <1.5 м",
      bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
      timeOfDay: "12-16 ч (обед) — пик в полдень",
      gear: "Донка, поплавочная удочка",
      note: "Осенний жор — карась активно кормится, накапливая жир к зиме. Стаи и глубина",
      waterBodyType: waterBodyTypeCommon,
      weather: "Тёплые, пасмурные, безветренные дни без осадков. " +
        "Стабильное давление обязательно — карась чувствителен к давлению осенью. " +
        "Потепление после заморозков — кратковременный всплеск",
    };
  }
  if (month === 11) {
    // Ноябрь — узкое окно, не раньше 10 утра
    if (wt < 4) {
      return {
        depth: "Глубокие ямы с ракушечным или глиняным дном, коряжник, родники, устья",
        bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
        timeOfDay: "10-14 ч (узкое окно). Иногда — «час в день»",
        gear: "Донка, поплавочная удочка",
        note: "Близко к глухозимью. Перед уходом на зимовку большую роль играют погодные условия",
        waterBodyType: waterBodyTypeCommon,
        weather: "Пасмурно, стабильный небольшой мороз до -5°C. Яркое солнце пугает",
      };
    }
    return {
      depth: "Бровки, ямы с твёрдым дном, устья впадающих рек, коряжник на глубине. " +
        "Избегать мелководья <1.5 м",
      bait: "Опарыш, червь. Во время осеннего жора карась не против и жмыха с добавлением пуфика (по ароматам экспериментируйте).",
      timeOfDay: "10-14 ч (узкое окно). Активность сильно сокращается",
      gear: "Донка, поплавочная удочка",
      note: "Конец осеннего жора, карась готовится к зимовке. Скоро клюёт только «час в день»",
      waterBodyType: waterBodyTypeCommon,
      weather: "Тёплые, пасмурные, безветренные дни. Стабильное давление обязательно",
    };
  }

  // Fallback (не должно сработать, но на всякий)
  return {
    depth: "Различные глубины и рельеф дна",
    bait: "Опарыш, червь",
    timeOfDay: "Утро и вечер",
    gear: "Донка, поплавочная удочка",
    waterBodyType: waterBodyTypeCommon,
  };
}

// Compute the windSpeed sub-score per species (mirrors scoreForSpecies logic).
function windSpeedSubscore(species: Species, speed: number): number {
  if (species === "сом") return windSpeedScore(speed, 1, 3, 5);
  if (species === "щука") return windSpeedScore(speed, 2, 5, 8);
  if (species === "карась") return windSpeedScore(speed, 1, 4, 7);
  return windSpeedScore(speed, 1, 5, 8); // сазан
}

// Time-of-day sub-score per species. We can't recover minutesFromSunEvent from the
// hour, so we use the already-stored isNight flag plus the hour's local time to
// Best-effort recovery of timeOfDay sub-score (same species-specific logic as forecast.ts).
// Since hour.minutesFromSunEvent is not on the API response, we approximate using
// hour-of-day buckets. The exact Gaussian curve is in forecast.ts; here we bucket by hour.
function timeOfDaySubscore(species: Species, hour: ForecastHour): number {
  const hr = parseInt(hour.time.slice(11, 13), 10);
  const isNight = hour.isNight;

  // Define "dawn/dusk" window: hours 5-8 (morning) or 18-21 (evening) — typical sunrise/sunset ± 1h.
  const isDawn = hr >= 5 && hr <= 8;
  const isDusk = hr >= 18 && hr <= 21;
  const isDawnDusk = isDawn || isDusk;

  if (species === "сом") {
    // Nocturnal: peak at night, decent at dawn/dusk, low mid-day
    if (isNight) return 95;
    if (isDawnDusk) return 80;
    return 25;
  }
  if (species === "щука") {
    // Predator: peak at dawn/dusk, good mid-day (hunts), low at night
    if (isNight) return 25;
    if (isDawnDusk) return 90;
    return 65; // daytime baseline
  }
  // Карась, сазан: peak at dawn/dusk, medium mid-day, low at night
  if (isNight) return 25;
  if (isDawnDusk) return 90;
  return 50; // daytime baseline
}

// Per-factor brief explanation. Uses hour data + species to produce Russian text.
function explainFactor(
  factor: string,
  hour: ForecastHour,
  species: Species,
  subscore: number,
): string {
  switch (factor) {
    case "waterTemp": {
      const wt = hour.waterTemp.toFixed(1);
      const target = species === "карась" ? "нужно 14-16°C"
        : species === "сазан" ? "нужно 22-26°C"
        : species === "сом" ? "нужно 25-28°C"
        : species === "щука" ? "нужно 10-12°C, активна 4-15°C"
        : "нужно 10-12°C";
      if (subscore < 25) return `Вода ${wt}°C → ${SPECIES_LABELS[species].toLowerCase()} почти неактивен (${target})`;
      if (subscore < 50) return `Вода ${wt}°C → активность слабая (${target})`;
      if (subscore < 80) return `Вода ${wt}°C → активность средняя (${target})`;
      return `Вода ${wt}°C → комфортная температура`;
    }
    case "pressureTrend":
      return `${hour.pressureTrendLabel} → ${subscore >= 70 ? "рыба адаптирована" : subscore >= 40 ? "рыба насторожена" : "рыба в стрессе"}`;
    case "pressureValue": {
      const p = hour.pressure.toFixed(0);
      if (subscore >= 80) return `Давление ${p} мм — оптимальный диапазон (745-765)`;
      if (subscore >= 60) return `Давление ${p} мм — пониженное, рыба уходит на глубину`;
      if (subscore >= 40) return `Давление ${p} мм — повышенное, клёв слабее днём`;
      return `Давление ${p} мм — экстремальное для рыбы`;
    }
    case "windSpeed": {
      const v = hour.windSpeed.toFixed(1);
      if (subscore >= 80) return `Ветер ${v} м/с → комфортно`;
      if (subscore >= 40) return `Ветер ${v} м/с → терпимо`;
      return `Ветер ${v} м/с → слишком сильный`;
    }
    case "windDirection": {
      const dir = windDirFullLabel(hour.windDir) ?? "—";
      if (subscore >= 80) return `${dir} ветер — тёплый, хороший клёв`;
      if (subscore >= 60) return `${dir} ветер — средний клёв`;
      if (subscore >= 40) return `${dir} ветер — прохладный, средне`;
      return `${dir} ветер — холодный, рыба менее активна`;
    }
    case "timeOfDay": {
      // Species-specific labels based on the new timeOfDay logic
      if (species === "сом") {
        if (subscore >= 80) return "Ночь — пик активности сома";
        if (subscore >= 50) return "Сумерки — сом активен";
        return "День — сом пассивен (прячется в ямах)";
      }
      if (species === "щука") {
        if (subscore >= 85) return "Зорька — пик охоты щуки";
        if (subscore >= 60) return "День — щука продолжает охотиться";
        return "Ночь — щука неактивна (визуальный охотник)";
      }
      // Карась, сазан
      if (subscore >= 85) return "Зорька — пик клёва";
      if (subscore >= 45) return "День — клюёт, но слабее";
      return "Ночь — неактивны";
    }
    case "moonPhase": {
      if (subscore >= 80) return `Лунный день ${hour.lunarDay} → отличный клёв`;
      if (subscore >= 60) return `Лунный день ${hour.lunarDay} → хороший клёв`;
      if (subscore >= 40) return `Лунный день ${hour.lunarDay} → слабый клёв`;
      return `Лунный день ${hour.lunarDay} → плохой клёв`;
    }
    case "cloudCover": {
      const c = Math.round(hour.cloudCover);
      if (subscore >= 80) return `Облачность ${c}% — щука активна при пасмурной погоде`;
      if (subscore >= 50) return `Облачность ${c}% — умеренная активность`;
      return `Облачность ${c}% — малооблачно, щука осторожна`;
    }
    default:
      return "";
  }
}

interface FactorRow {
  factor: string; // internal key
  name: string; // Russian name
  weight: number; // 0..1
  subscore: number; // 0..100
  contribution: number; // subscore × weight
  explanation: string;
}

function buildFactorRows(
  hour: ForecastHour,
  species: Species,
  weights: FishWeights,
): { rows: FactorRow[]; baseScore: number; tempGate: number; finalScore: number } {
  const input = hourToInput(hour);
  const rows: FactorRow[] = [];
  let total = 0;
  let weightSum = 0;
  let waterTempSubscore: number | null = null;

  // Проверяем: rivers under ice? Если сезон ледовый — ветровые факторы
  // не показываем (подо льдом ветер не влияет на клёв).
  const seasonInfo = hour.seasonStatus?.[species];
  const isUnderIce = seasonInfo && (
    seasonInfo.label.includes("лёд") ||
    seasonInfo.label.includes("льду") ||
    seasonInfo.label.includes("Глухозимье") ||
    seasonInfo.label.includes("зимовальн") ||
    seasonInfo.label.includes("спячк")
  );

  if (weights.waterTemp) {
    const s = waterTempScore(species, input.waterTemp);
    waterTempSubscore = s;
    rows.push({
      factor: "waterTemp",
      name: FACTOR_NAMES.waterTemp,
      weight: weights.waterTemp,
      subscore: s,
      contribution: s * weights.waterTemp,
      explanation: explainFactor("waterTemp", hour, species, s),
    });
    total += weights.waterTemp * s;
    weightSum += weights.waterTemp;
  }
  if (weights.pressureTrend) {
    const s = pressureTrendScore(input.pressureTrend, species);
    rows.push({
      factor: "pressureTrend",
      name: FACTOR_NAMES.pressureTrend,
      weight: weights.pressureTrend,
      subscore: s,
      contribution: s * weights.pressureTrend,
      explanation: explainFactor("pressureTrend", hour, species, s),
    });
    total += weights.pressureTrend * s;
    weightSum += weights.pressureTrend;
  }
  if (weights.pressureValue) {
    const s = pressureValueScore(input.pressureMmHg);
    rows.push({
      factor: "pressureValue",
      name: FACTOR_NAMES.pressureValue,
      weight: weights.pressureValue,
      subscore: s,
      contribution: s * weights.pressureValue,
      explanation: explainFactor("pressureValue", hour, species, s),
    });
    total += weights.pressureValue * s;
    weightSum += weights.pressureValue;
  }
  // Wind speed — пропускаем подо льдом (не влияет на клёв)
  if (weights.windSpeed && !isUnderIce) {
    const s = windSpeedSubscore(species, input.windSpeed);
    rows.push({
      factor: "windSpeed",
      name: FACTOR_NAMES.windSpeed,
      weight: weights.windSpeed,
      subscore: s,
      contribution: s * weights.windSpeed,
      explanation: explainFactor("windSpeed", hour, species, s),
    });
    total += weights.windSpeed * s;
    weightSum += weights.windSpeed;
  }
  // Wind direction — пропускаем подо льдом (не влияет на клёв)
  if (weights.windDirection && !isUnderIce) {
    const s = windDirScore(input.windDir, [180, 225, 270]);
    rows.push({
      factor: "windDirection",
      name: FACTOR_NAMES.windDirection,
      weight: weights.windDirection,
      subscore: s,
      contribution: s * weights.windDirection,
      explanation: explainFactor("windDirection", hour, species, s),
    });
    total += weights.windDirection * s;
    weightSum += weights.windDirection;
  }
  if (weights.timeOfDay) {
    const s = timeOfDaySubscore(species, hour);
    rows.push({
      factor: "timeOfDay",
      name: FACTOR_NAMES.timeOfDay,
      weight: weights.timeOfDay,
      subscore: s,
      contribution: s * weights.timeOfDay,
      explanation: explainFactor("timeOfDay", hour, species, s),
    });
    total += weights.timeOfDay * s;
    weightSum += weights.timeOfDay;
  }
  if (weights.moonPhase) {
    const s = moonPhaseScore(input.lunarDay);
    rows.push({
      factor: "moonPhase",
      name: FACTOR_NAMES.moonPhase,
      weight: weights.moonPhase,
      subscore: s,
      contribution: s * weights.moonPhase,
      explanation: explainFactor("moonPhase", hour, species, s),
    });
    total += weights.moonPhase * s;
    weightSum += weights.moonPhase;
  }
  if (weights.cloudCover) {
    const s = cloudCoverScore(input.cloudCover, "overcast");
    rows.push({
      factor: "cloudCover",
      name: FACTOR_NAMES.cloudCover,
      weight: weights.cloudCover,
      subscore: s,
      contribution: s * weights.cloudCover,
      explanation: explainFactor("cloudCover", hour, species, s),
    });
    total += weights.cloudCover * s;
    weightSum += weights.cloudCover;
  }

  const baseScore = weightSum > 0 ? Math.round(total / weightSum) : 0;
  const tempGate = waterTempSubscore != null ? Math.min(1, waterTempSubscore / 50) : 1;
  const finalScore = Math.round(baseScore * tempGate);
  return { rows, baseScore, tempGate, finalScore };
}

export function ScoreBreakdownDialog({
  open,
  onOpenChange,
  hour,
  species,
  weights,
  headerLabel,
  seasonInfo,
}: ScoreBreakdownDialogProps) {
  const breakdown = useMemo(() => {
    if (!hour) return null;
    return buildFactorRows(hour, species, weights);
  }, [hour, species, weights]);

  // Use provided seasonInfo (from API) or compute locally from hour.time + waterTemp.
  const computedSeason = useMemo<SeasonInfo | null>(() => {
    if (!hour) return null;
    if (seasonInfo) return seasonInfo;
    const month = new Date(hour.time + ":00Z").getUTCMonth() + 1;
    return getSeasonStatus(species, month, hour.waterTemp);
  }, [hour, species, seasonInfo]);

  const seasonMult = computedSeason ? seasonModifier(computedSeason.status) : 1.0;

  const finalScore = hour?.scores?.[species] ?? 0;
  const color = biteColor(finalScore);
  const topFactorsList = hour?.topFactors?.[species] ?? [];
  const fishingTips = hour ? getFishingTips(species, hour) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto nice-scroll">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Thermometer className="h-4 w-4 text-accent" />
            Почему такая оценка?
          </DialogTitle>
          <DialogDescription>
            Разбор баллов для выбранной рыбы
          </DialogDescription>
        </DialogHeader>

        {!hour || !breakdown ? (
          <div className="text-sm text-muted-foreground">Нет данных</div>
        ) : (
          <div className="space-y-3">
            {/* Season section — at the top so user understands context first */}
            {computedSeason && (
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                <div className="text-xs text-muted-foreground uppercase">Сезон</div>
                <div className="text-sm font-medium">{computedSeason.label}</div>
                <div className="text-xs text-muted-foreground">{computedSeason.description}</div>
                {seasonMult !== 1.0 && (
                  <div className="text-xs">Множитель сезона: ×{seasonMult.toFixed(2)}</div>
                )}
              </div>
            )}

            {/* Fishing tips — рекомендации по лову (расширенные по статьям) */}
            {fishingTips && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
                <div className="text-xs font-medium text-primary uppercase flex items-center gap-1.5">
                  <Fish className="h-3.5 w-3.5" /> Рекомендации по лову
                </div>
                <div className="space-y-1.5 text-xs">
                  <TipRow label="Глубина" value={fishingTips.depth} />
                  <TipRow label="Насадка" value={fishingTips.bait} />
                  <TipRow label="Время" value={fishingTips.timeOfDay} />
                  <TipRow label="Снасти" value={fishingTips.gear} />
                  {fishingTips.weather && (
                    <TipRow label="Погода" value={fishingTips.weather} />
                  )}
                  {fishingTips.waterBodyType && (
                    <TipRow label="Тип водоёма" value={fishingTips.waterBodyType} multiline />
                  )}
                  {fishingTips.note && (
                    <div className="pt-1.5 mt-1.5 border-t border-primary/20 text-muted-foreground italic">
                      {fishingTips.note}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Title row */}
            <div className="flex items-center justify-between rounded-lg border border-border p-3 bg-card">
              <div className="flex flex-col">
                <span className="text-xs text-muted-foreground">
                  {headerLabel ? `${headerLabel} — ` : ""}Оценка клёва
                </span>
                <span className="text-sm font-semibold">{SPECIES_LABELS[species]}</span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold tabular-nums" style={{ color }}>
                  {finalScore}
                </span>
                <span className="text-xs text-muted-foreground">/ 100</span>
                <span className="text-xs text-muted-foreground ml-2">— {biteLabel(finalScore).toLowerCase()}</span>
              </div>
            </div>

            {/* tempGate warning */}
            {breakdown.tempGate < 1.0 && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-destructive">
                      Температурный множитель: ×{breakdown.tempGate.toFixed(2)}
                    </div>
                    <div className="text-muted-foreground mt-0.5">
                      Рыба физически неактивна при этой температуре воды — оценка снижена принудительно.
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Per-factor rows */}
            <div className="space-y-2">
              {/* Подо льдом ветер не влияет — показываем информационную плашку */}
              {computedSeason && (computedSeason.label.includes("лёд") || computedSeason.label.includes("льду") || computedSeason.label.includes("Глухозимье") || computedSeason.label.includes("зимовальн") || computedSeason.label.includes("спячк")) && (
                <div className="rounded-lg border border-blue-400/30 bg-blue-50 dark:bg-blue-950/20 p-2 text-[11px] text-blue-700 dark:text-blue-300">
                  Подо льдом ветер не влияет на клёв — скорость и направление исключены из расчёта
                </div>
              )}
              {breakdown.rows.map((r) => (
                <div key={r.factor} className="rounded-lg border border-border p-2.5 bg-card">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{r.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {r.subscore}/100 · вес {Math.round(r.weight * 100)}%
                    </span>
                  </div>
                  {/* Mini bar */}
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden mt-1">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${r.subscore}%`, background: biteColor(r.subscore) }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground mt-1">
                    <span>Вклад: {r.contribution.toFixed(1)}</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1 leading-snug">
                    {r.explanation}
                  </div>
                </div>
              ))}
            </div>

            {/* Final calculation */}
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs">
              <div className="font-medium text-primary mb-1">Итоговый расчёт</div>
              <div className="text-muted-foreground">
                Базовая оценка: <span className="font-semibold text-foreground">{breakdown.baseScore}</span>
                {breakdown.tempGate < 1.0 && (
                  <>
                    {" → ×"}{breakdown.tempGate.toFixed(2)} (темп.) = <span className="font-semibold text-foreground">{breakdown.finalScore}</span>
                  </>
                )}
                {seasonMult !== 1.0 && (
                  <div className="mt-1">
                    {"→ ×"}{seasonMult.toFixed(2)} (сезон) = <span className="font-semibold text-foreground">{Math.min(100, Math.round(breakdown.finalScore * seasonMult))}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Top 2 factors */}
            {topFactorsList.length > 0 && (
              <div className="text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">Топ-факторы: </span>
                {topFactorsList.join(", ")}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// Компонент-строка для подсказок: «Метка: значение».
// multiline — для длинных значений (тип водоёма, тактика) — текст переносится
// на несколько строк под меткой. Для коротких — текст на одной строке с меткой.
function TipRow({
  label,
  value,
  multiline = false,
}: {
  label: string;
  value: string;
  multiline?: boolean;
}) {
  if (multiline) {
    return (
      <div className="flex gap-2">
        <span className="text-muted-foreground shrink-0 w-16">{label}:</span>
        <span className="text-foreground leading-snug">{value}</span>
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <span className="text-muted-foreground shrink-0 w-16">{label}:</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}
