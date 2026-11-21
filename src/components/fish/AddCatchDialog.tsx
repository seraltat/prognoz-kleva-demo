"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiPost, type SpotDTO } from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAppStore } from "@/store/app-store";
import { ALL_SPECIES, SPECIES_LABELS, type Species } from "@/lib/species";
import { Camera, Fish, Loader2, Search, X } from "lucide-react";

interface AddCatchDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  spots: SpotDTO[];
}

const BAITS = ["Червь земляной", "Червь навозный", "Червь полосатик", "Червь майханский", "Червь японец", "Опарыш", "Кукуруза", "Бойл", "Блесна", "Воблер", "Силикон", "Тесто", "Живец", "Макуха", "Перловка"];

// Разнорыбица sub-types — only shown for spot "Канал". The stored species
// is the specific fish name (e.g. "Монгольский краснопёр"). These entries
// are NOT in ALL_SPECIES, so analytics ignores them automatically.
const RAZNORYBICA_TYPES = ["Монгольский краснопёр", "Остробрюшка", "Касатка", "Конёк"];
const RAZNORYBICA_KEY = "Разнорыбица";

function nowLocalInput(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

// Client-side image resize: scales the longest side down to `maxSize` and
// re-encodes as JPEG quality `quality`. Returns a base64 data URL, or null
// on failure (e.g. broken image). Used for both photo upload and identify-fish.
async function resizeImage(
  file: File,
  maxSize: number = 400,
  quality: number = 0.7
): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let { width, height } = img;
        if (width > height) {
          if (width > maxSize) {
            height = height * (maxSize / width);
            width = maxSize;
          }
        } else {
          if (height > maxSize) {
            width = width * (maxSize / height);
            height = maxSize;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => resolve(null);
      img.src = e.target?.result as string;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

// Compute the species string to send to the API. If the dropdown value is
// "Разнорыбица", use the sub-type name; otherwise use the dropdown value
// as-is (one of ALL_SPECIES keys, or a custom VLM-identified string).
function resolveSpecies(species: string, raznorybicaType: string): string {
  if (species === RAZNORYBICA_KEY) {
    return raznorybicaType || "";
  }
  return species;
}

// True when the currently selected species is a "разнорыбица" entry. Used to
// hide the length field per spec ("количество и ср.вес будет достаточно").
function isRaznorybica(species: string): boolean {
  return species === RAZNORYBICA_KEY;
}

export function AddCatchDialog({ open, onOpenChange, spots }: AddCatchDialogProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { currentSpotId, currentSessionId } = useAppStore();

  const [tab, setTab] = useState<"single" | "batch">("single");

  // ---- single mode state ----
  const [species, setSpecies] = useState<string>("карась");
  const [raznorybicaType, setRaznorybicaType] = useState<string>(RAZNORYBICA_TYPES[0]);
  const [weight, setWeight] = useState<string>("");
  const [length, setLength] = useState<string>("");
  const [bait, setBait] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [spotId, setSpotId] = useState<string>(currentSpotId ?? spots[0]?.id ?? "");
  const [caughtAt, setCaughtAt] = useState<string>(nowLocalInput);

  // ---- batch mode state ----
  const [bSpecies, setBSpecies] = useState<string>("карась");
  const [bRaznorybicaType, setBRaznorybicaType] = useState<string>(RAZNORYBICA_TYPES[0]);
  const [bQuantity, setBQuantity] = useState<string>("1");
  const [bWeight, setBWeight] = useState<string>("");
  const [bLength, setBLength] = useState<string>("");
  const [bBait, setBBait] = useState<string>("");
  const [bNotes, setBNotes] = useState<string>("");
  const [bPhoto, setBPhoto] = useState<string | null>(null);
  const [bSpotId, setBSpotId] = useState<string>(currentSpotId ?? spots[0]?.id ?? "");
  const [bCaughtAt, setBCaughtAt] = useState<string>(nowLocalInput);

  // ---- identify-fish state ----
  const [identifying, setIdentifying] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const bPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const identifyInputRef = useRef<HTMLInputElement | null>(null);
  const bIdentifyInputRef = useRef<HTMLInputElement | null>(null);

  // Spot name → "Канал" check. Разнорыбица option is only visible when
  // the selected spot is named exactly "Канал".
  const selectedSpotName =
    spots.find((s) => s.id === spotId)?.name ?? null;
  const isKanalSpot = selectedSpotName === "Канал";

  const bSelectedSpotName =
    spots.find((s) => s.id === bSpotId)?.name ?? null;
  const bIsKanalSpot = bSelectedSpotName === "Канал";

  // When spot changes away from "Канал" while Разнорыбица is selected,
  // reset back to "карась" so the user doesn't end up with an invalid
  // species value (Разнорыбица is only valid for Канал).
  function ensureSpeciesValidForSpot(
    currentSpotIsKanal: boolean,
    currentSpecies: string,
    setter: (v: string) => void
  ) {
    if (!currentSpotIsKanal && currentSpecies === RAZNORYBICA_KEY) {
      setter("карась");
    }
  }

  // Photo handlers
  async function handlePhotoSelected(
    file: File | undefined,
    setter: (v: string | null) => void
  ) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Это не изображение", variant: "destructive" });
      return;
    }
    const resized = await resizeImage(file);
    if (!resized) {
      toast({ title: "Не удалось обработать фото", variant: "destructive" });
      return;
    }
    setter(resized);
  }

  // Identify-fish handler — works for both single and batch modes.
  async function handleIdentify(
    file: File | undefined,
    isKanal: boolean,
    applySpecies: (s: string) => void,
    applyRaznorybicaType: (s: string) => void
  ) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Это не изображение", variant: "destructive" });
      return;
    }
    setIdentifying(true);
    try {
      const resized = await resizeImage(file);
      if (!resized) {
        throw new Error("Не удалось обработать фото");
      }
      const r = await apiPost<{ species: string }>("/identify-fish", {
        image: resized,
      });
      const result = (r.species || "").trim();
      if (!result) {
        throw new Error("Пустой ответ");
      }
      // Try to match the response against known species (case-insensitive).
      // 1) ALL_SPECIES keys (e.g. "карась")
      const matchedKey = ALL_SPECIES.find(
        (s) => s.toLowerCase() === result.toLowerCase()
      );
      if (matchedKey) {
        applySpecies(matchedKey);
        toast({ title: "Определено", description: SPECIES_LABELS[matchedKey] });
        return;
      }
      // 2) SPECIES_LABELS values (e.g. "Карась" → "карась")
      const matchedLabel = (Object.entries(SPECIES_LABELS) as [Species, string][])
        .find(([, label]) => label.toLowerCase() === result.toLowerCase());
      if (matchedLabel) {
        applySpecies(matchedLabel[0]);
        toast({ title: "Определено", description: matchedLabel[1] });
        return;
      }
      // 3) RAZNORYBICA_TYPES — only meaningful when the spot is "Канал".
      const matchedRazn = RAZNORYBICA_TYPES.find(
        (t) => t.toLowerCase() === result.toLowerCase()
      );
      if (matchedRazn && isKanal) {
        applySpecies(RAZNORYBICA_KEY);
        applyRaznorybicaType(matchedRazn);
        toast({ title: "Определено", description: matchedRazn });
        return;
      }
      // 4) Unknown — still surface the result via toast, but don't change
      // the dropdown (the user can manually pick Разнорыбица + sub-type or
      // one of the main species). The spec says "still fills it in" — for
      // unmatched results we surface it via toast; the underlying species
      // state is left alone since the dropdown has no option for it.
      toast({
        title: "Определено",
        description: result,
      });
    } catch (e) {
      const msg = (e as Error).message || "";
      const isNetwork =
        msg.includes("Failed to fetch") ||
        msg.includes("NetworkError") ||
        msg.includes("502");
      toast({
        title: isNetwork
          ? "Не удалось определить (нет интернета)"
          : "Не удалось определить",
        variant: "destructive",
      });
    } finally {
      setIdentifying(false);
    }
  }

  const singleMutation = useMutation({
    mutationFn: async () => {
      const resolvedSpecies = resolveSpecies(species, raznorybicaType);
      if (!resolvedSpecies) {
        throw new Error("Выберите подвид разнорыбицы");
      }
      const w = parseFloat(weight);
      const l = length ? parseFloat(length) : null;
      if (!spotId || Number.isNaN(w)) {
        throw new Error("Укажите место и вес");
      }
      // Only snapshot conditions when the species is one of the
      // algorithm-supported ones (разнорыбица sub-types have no scoring).
      let snapshot: {
        waterTemp?: number | null;
        airTemp?: number | null;
        windSpeed?: number | null;
        windDir?: number | null;
        pressure?: number | null;
        moonPhase?: number | null;
        predictedScore?: number | null;
      } = {};
      if (ALL_SPECIES.includes(resolvedSpecies as Species)) {
        try {
          const f = await api.forecast({ spotId });
          // Сравниваем по строке часа (local time) — не через ms,
          // чтобы избежать timezone bug (h.time + "Z" интерпретирует local как UTC)
          const caughtHourStr = caughtAt.slice(0, 13); // "2026-11-02T14"
          const hour = f.hours.find((h) => h.time.slice(0, 13) === caughtHourStr);
          if (hour) {
            snapshot = {
              waterTemp: hour.waterTemp,
              airTemp: hour.airTemp,
              windSpeed: hour.windSpeed,
              windDir: hour.windDir,
              pressure: hour.pressure,
              moonPhase: hour.moonPhase,
              predictedScore: hour.scores[resolvedSpecies as Species] ?? null,
            };
          }
        } catch {
          // network problem — proceed without snapshot
        }
      }
      return api.catches.create({
        spotId,
        species: resolvedSpecies,
        weightKg: w,
        lengthCm: l,
        caughtAt: new Date(caughtAt).toISOString(),
        bait: bait || undefined,
        notes: notes || undefined,
        photo: photo || undefined,
        sessionId: currentSessionId ?? undefined,
        ...snapshot,
      });
    },
    onSuccess: () => {
      toast({ title: "Улов записан" });
      qc.invalidateQueries({ queryKey: ["catches"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      onOpenChange(false);
      setWeight("");
      setLength("");
      setNotes("");
      setPhoto(null);
    },
    onError: (e: Error) => {
      toast({ title: "Ошибка", description: e.message, variant: "destructive" });
    },
  });

  const batchMutation = useMutation({
    mutationFn: async () => {
      const resolvedSpecies = resolveSpecies(bSpecies, bRaznorybicaType);
      if (!resolvedSpecies) {
        throw new Error("Выберите подвид разнорыбицы");
      }
      const count = Math.max(1, Math.min(50, Math.floor(Number(bQuantity) || 1)));
      const w = parseFloat(bWeight);
      const l = bLength ? parseFloat(bLength) : null;
      if (!bSpotId || Number.isNaN(w)) {
        throw new Error("Укажите место и средний вес");
      }
      if (count < 1 || count > 50) {
        throw new Error("Количество: от 1 до 50");
      }
      let snapshot: {
        waterTemp?: number | null;
        airTemp?: number | null;
        windSpeed?: number | null;
        windDir?: number | null;
        pressure?: number | null;
        moonPhase?: number | null;
        predictedScore?: number | null;
      } = {};
      if (ALL_SPECIES.includes(resolvedSpecies as Species)) {
        try {
          const f = await api.forecast({ spotId: bSpotId });
          // Сравниваем по строке часа (local time) — не через ms
          const bCaughtHourStr = bCaughtAt.slice(0, 13);
          const hour = f.hours.find((h) => h.time.slice(0, 13) === bCaughtHourStr);
          if (hour) {
            snapshot = {
              waterTemp: hour.waterTemp,
              airTemp: hour.airTemp,
              windSpeed: hour.windSpeed,
              windDir: hour.windDir,
              pressure: hour.pressure,
              moonPhase: hour.moonPhase,
              predictedScore: hour.scores[resolvedSpecies as Species] ?? null,
            };
          }
        } catch {
          // network problem — proceed without snapshot
        }
      }
      return api.catches.batch({
        count,
        spotId: bSpotId,
        species: resolvedSpecies,
        weightKg: w,
        lengthCm: l,
        caughtAt: new Date(bCaughtAt).toISOString(),
        bait: bBait || undefined,
        notes: bNotes || undefined,
        photo: bPhoto || undefined,
        sessionId: currentSessionId ?? undefined,
        ...snapshot,
      });
    },
    onSuccess: (data) => {
      toast({ title: `Записано: ${data.count} ${pluralize(data.count)}` });
      qc.invalidateQueries({ queryKey: ["catches"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
      onOpenChange(false);
      setBQuantity("1");
      setBWeight("");
      setBLength("");
      setBNotes("");
      setBPhoto(null);
    },
    onError: (e: Error) => {
      toast({ title: "Ошибка", description: e.message, variant: "destructive" });
    },
  });

  const pending = singleMutation.isPending || batchMutation.isPending;

  // Render the species Select for either mode. Includes the Разнорыбица
  // option only when the selected spot is named "Канал".
  function renderSpeciesSelect(
    value: string,
    onValue: (v: string) => void,
    isKanal: boolean
  ) {
    return (
      <Select
        value={value}
        onValueChange={(v) => {
          onValue(v);
        }}
      >
        <SelectTrigger className="h-11">
          <SelectValue placeholder="Выберите вид" />
        </SelectTrigger>
        <SelectContent>
          {ALL_SPECIES.map((s) => (
            <SelectItem key={s} value={s}>
              {SPECIES_LABELS[s]}
            </SelectItem>
          ))}
          {isKanal && (
            <SelectItem value={RAZNORYBICA_KEY}>{RAZNORYBICA_KEY}</SelectItem>
          )}
        </SelectContent>
      </Select>
    );
  }

  // Render the sub-type Select for Разнорыбица.
  function renderRaznorybicaSelect(
    value: string,
    onValue: (v: string) => void
  ) {
    return (
      <Select value={value} onValueChange={onValue}>
        <SelectTrigger className="h-11">
          <SelectValue placeholder="Выберите подвид" />
        </SelectTrigger>
        <SelectContent>
          {RAZNORYBICA_TYPES.map((t) => (
            <SelectItem key={t} value={t}>
              {t}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  // Render the photo upload section (button + thumbnail with remove).
  function renderPhotoSection(
    photoValue: string | null,
    setter: (v: string | null) => void,
    inputRef: React.RefObject<HTMLInputElement | null>
  ) {
    return (
      <div className="space-y-1">
        <Label>Фото улова</Label>
        <div className="flex items-center gap-3">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              void handlePhotoSelected(f, setter);
              e.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
          >
            <Camera className="h-4 w-4 mr-1" />
            {photoValue ? "Изменить фото" : "📷 Добавить фото"}
          </Button>
          {photoValue && (
            <div className="relative">
              <img
                src={photoValue}
                alt="Фото улова"
                className="w-[60px] h-[60px] object-cover rounded-md border border-border"
              />
              <button
                type="button"
                onClick={() => setter(null)}
                aria-label="Удалить фото"
                className="absolute -top-2 -right-2 bg-background border border-border rounded-full w-5 h-5 flex items-center justify-center hover:bg-muted"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Render the "Определить рыбу" button (uses a hidden file input + VLM API).
  function renderIdentifyButton(
    isKanal: boolean,
    applySpecies: (s: string) => void,
    applyRaznorybicaType: (s: string) => void,
    inputRef: React.RefObject<HTMLInputElement | null>
  ) {
    return (
      <div className="space-y-1">
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            void handleIdentify(
              f,
              isKanal,
              applySpecies,
              applyRaznorybicaType
            );
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          disabled={identifying}
          onClick={() => inputRef.current?.click()}
        >
          {identifying ? (
            <Loader2 className="h-4 w-4 mr-1 animate-spin" />
          ) : (
            <Search className="h-4 w-4 mr-1" />
          )}
          {identifying ? "Определяем…" : "🔍 Определить рыбу"}
        </Button>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto nice-scroll">
        <DialogHeader>
          <DialogTitle>Записать улов</DialogTitle>
          <DialogDescription>Запишите пойманную рыбу</DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "single" | "batch")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="single">Одна рыба</TabsTrigger>
            <TabsTrigger value="batch">Несколько рыб</TabsTrigger>
          </TabsList>

          {/* ---- Single mode ---- */}
          <TabsContent value="single" className="space-y-3 mt-3">
            <div className="space-y-1">
              <Label>Вид рыбы</Label>
              {renderSpeciesSelect(species, (v) => {
                setSpecies(v);
              }, isKanalSpot)}
              {isKanalSpot && isRaznorybica(species) && (
                <div className="pt-2">
                  <Label className="text-xs text-muted-foreground">Подвид разнорыбицы</Label>
                  <div className="pt-1">
                    {renderRaznorybicaSelect(raznorybicaType, setRaznorybicaType)}
                  </div>
                </div>
              )}
              {/* Note: when spot ≠ Канал and species happens to be Разнорыбица,
                  reset to a valid species so save doesn't fail. */}
              {!isKanalSpot && species === RAZNORYBICA_KEY && (
                <p className="text-[11px] text-muted-foreground mt-1">
                  Разнорыбица доступна только для места «Канал».
                </p>
              )}
            </div>

            {renderIdentifyButton(
              isKanalSpot,
              (s) => setSpecies(s),
              (s) => setRaznorybicaType(s),
              identifyInputRef
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="catch-weight">Вес (кг)</Label>
                <Input id="catch-weight" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="0.8" />
              </div>
              {/* Hide length for разнорыбица — user said "количество и ср.вес будет достаточно". */}
              {!isRaznorybica(species) && (
                <div className="space-y-1">
                  <Label htmlFor="catch-length">Длина (см)</Label>
                  <Input id="catch-length" inputMode="decimal" value={length} onChange={(e) => setLength(e.target.value)} placeholder="32" />
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label>Место</Label>
              <Select
                value={spotId}
                onValueChange={(v) => {
                  setSpotId(v);
                  ensureSpeciesValidForSpot(
                    spots.find((s) => s.id === v)?.name === "Канал",
                    species,
                    setSpecies
                  );
                }}
              >
                <SelectTrigger className="h-11">
                  <SelectValue placeholder="Выберите место" />
                </SelectTrigger>
                <SelectContent>
                  {spots.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {renderPhotoSection(photo, setPhoto, photoInputRef)}

            <div className="space-y-1">
              <Label htmlFor="catch-bait">Наживка</Label>
              <Input id="catch-bait" value={bait} onChange={(e) => setBait(e.target.value)} placeholder="Червь" list="bait-options" />
              <datalist id="bait-options">
                {BAITS.map((b) => <option key={b} value={b} />)}
              </datalist>
            </div>

            <div className="space-y-1">
              <Label htmlFor="catch-time">Дата и время</Label>
              <Input id="catch-time" type="datetime-local" value={caughtAt} onChange={(e) => setCaughtAt(e.target.value)} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="catch-notes">Заметки</Label>
              <Textarea id="catch-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Глубина, течение, снасть…" rows={2} />
            </div>
          </TabsContent>

          {/* ---- Batch mode ---- */}
          <TabsContent value="batch" className="space-y-3 mt-3">
            <div className="space-y-1">
              <Label>Вид рыбы</Label>
              {renderSpeciesSelect(bSpecies, (v) => {
                setBSpecies(v);
              }, bIsKanalSpot)}
              {bIsKanalSpot && isRaznorybica(bSpecies) && (
                <div className="pt-2">
                  <Label className="text-xs text-muted-foreground">Подвид разнорыбицы</Label>
                  <div className="pt-1">
                    {renderRaznorybicaSelect(bRaznorybicaType, setBRaznorybicaType)}
                  </div>
                </div>
              )}
              {!bIsKanalSpot && bSpecies === RAZNORYBICA_KEY && (
                <p className="text-[11px] text-muted-foreground mt-1">
                  Разнорыбица доступна только для места «Канал».
                </p>
              )}
            </div>

            {renderIdentifyButton(
              bIsKanalSpot,
              (s) => setBSpecies(s),
              (s) => setBRaznorybicaType(s),
              bIdentifyInputRef
            )}

            {/* For разнорыбица: hide length, show only количество + ср. вес.
                For regular species: show all three (количество, ср. вес, ср. длина). */}
            {isRaznorybica(bSpecies) ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="batch-count">Количество</Label>
                  <Input
                    id="batch-count"
                    inputMode="numeric"
                    type="number"
                    min={1}
                    max={50}
                    value={bQuantity}
                    onChange={(e) => setBQuantity(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="batch-weight">Ср. вес (кг)</Label>
                  <Input
                    id="batch-weight"
                    inputMode="decimal"
                    value={bWeight}
                    onChange={(e) => setBWeight(e.target.value)}
                    placeholder="0.2"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="batch-count">Количество</Label>
                  <Input
                    id="batch-count"
                    inputMode="numeric"
                    type="number"
                    min={1}
                    max={50}
                    value={bQuantity}
                    onChange={(e) => setBQuantity(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="batch-weight">Ср. вес (кг)</Label>
                  <Input
                    id="batch-weight"
                    inputMode="decimal"
                    value={bWeight}
                    onChange={(e) => setBWeight(e.target.value)}
                    placeholder="0.2"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="batch-length">Ср. длина (см)</Label>
                  <Input
                    id="batch-length"
                    inputMode="decimal"
                    value={bLength}
                    onChange={(e) => setBLength(e.target.value)}
                    placeholder="15"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label>Место</Label>
              <Select
                value={bSpotId}
                onValueChange={(v) => {
                  setBSpotId(v);
                  ensureSpeciesValidForSpot(
                    spots.find((s) => s.id === v)?.name === "Канал",
                    bSpecies,
                    setBSpecies
                  );
                }}
              >
                <SelectTrigger className="h-11">
                  <SelectValue placeholder="Выберите место" />
                </SelectTrigger>
                <SelectContent>
                  {spots.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {renderPhotoSection(bPhoto, setBPhoto, bPhotoInputRef)}

            <div className="space-y-1">
              <Label htmlFor="batch-bait">Наживка</Label>
              <Input id="batch-bait" value={bBait} onChange={(e) => setBBait(e.target.value)} placeholder="Червь" list="bait-options" />
              <datalist id="bait-options">
                {BAITS.map((b) => <option key={b} value={b} />)}
              </datalist>
            </div>

            <div className="space-y-1">
              <Label htmlFor="batch-time">Дата и время</Label>
              <Input id="batch-time" type="datetime-local" value={bCaughtAt} onChange={(e) => setBCaughtAt(e.target.value)} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="batch-notes">Заметки (ко всем рыбам)</Label>
              <Textarea id="batch-notes" value={bNotes} onChange={(e) => setBNotes(e.target.value)} placeholder="Глубина, течение, снасть…" rows={2} />
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button
            onClick={() => (tab === "single" ? singleMutation.mutate() : batchMutation.mutate())}
            disabled={pending}
          >
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                Сохранение…
              </>
            ) : (
              <>
                <Fish className="h-4 w-4 mr-1" />
                Сохранить
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Russian plural helper: "рыба" (1) / "рыбы" (2-4) / "рыб" (5+)
function pluralize(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "рыба";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "рыбы";
  return "рыб";
}
