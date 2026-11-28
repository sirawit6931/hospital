"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Baby,
  Building2,
  ChevronLeft,
  ChevronRight,
  Headphones,
  HeartPulse,
  MapPin,
  Navigation,
  Pill,
  Search,
  Stethoscope,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Category, MapNode } from "@/lib/api";
import { classifyBuilding } from "@/lib/hospital";
import {
  QUICK_SEARCH_TERMS,
  buildSearchSuggestions,
  type SearchSuggestion,
} from "@/lib/search";

export interface QuickPoiChip {
  id: string;
  label: string;
  icon: LucideIcon;
  iconColor: string;
  action:
    | { type: "filter"; categoryId: string }
    | { type: "search"; query: string }
    | { type: "services" }
    | { type: "all_buildings" };
}

export const QUICK_POI_CHIPS: QuickPoiChip[] = [
  {
    id: "poi-all",
    label: "ตึกทั้งหมด",
    icon: Building2,
    iconColor: "#334155",
    action: { type: "all_buildings" },
  },
  {
    id: "poi-er",
    label: "ฉุกเฉิน ER",
    icon: HeartPulse,
    iconColor: "#BE123C",
    action: { type: "search", query: "ฉุกเฉิน" },
  },
  {
    id: "poi-opd",
    label: "ผู้ป่วยนอก",
    icon: Stethoscope,
    iconColor: "#0F766E",
    action: { type: "search", query: "ผู้ป่วยนอก" },
  },
  {
    id: "poi-pharmacy",
    label: "รับยา / การเงิน",
    icon: Pill,
    iconColor: "#2563EB",
    action: { type: "search", query: "รับยา" },
  },
  {
    id: "poi-lab",
    label: "ตรวจ / รังสี",
    icon: Activity,
    iconColor: "#047857",
    action: { type: "search", query: "รังสี" },
  },
  {
    id: "poi-maternal",
    label: "เด็ก / สูติฯ",
    icon: Baby,
    iconColor: "#9F1239",
    action: { type: "search", query: "ร่มเย็น" },
  },
  {
    id: "poi-services",
    label: "จุดบริการ",
    icon: Headphones,
    iconColor: "#475569",
    action: { type: "services" },
  },
];

interface FloatingSearchOverlayProps {
  value: string;
  allBuildings: MapNode[];
  categories?: Category[];
  activeChipId: string | null;
  gpsStatus: "idle" | "locating" | "ready" | "fallback";
  onChange: (nextValue: string) => void;
  onSubmit: (query: string) => void;
  onClear: () => void;
  onFocusSearch?: () => void;
  onSelectSuggestion: (building: MapNode, fillText: string) => void;
  onRouteSuggestion: (building: MapNode) => void;
  onSelectPoiChip: (chip: QuickPoiChip) => void;
  onBrandClick?: () => void;
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length <= 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === trimmed.toLowerCase() ? (
          <mark
            key={i}
            className="bg-teal-100/90 text-[#0F766E] font-semibold rounded px-0.5"
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

const ADMIN_SECRET_TAPS = 5;
const TAP_WINDOW_MS = 1800;

export default function FloatingSearchOverlay({
  value,
  allBuildings,
  categories,
  activeChipId,
  gpsStatus,
  onChange,
  onSubmit,
  onClear,
  onFocusSearch,
  onSelectSuggestion,
  onRouteSuggestion,
  onSelectPoiChip,
  onBrandClick,
}: FloatingSearchOverlayProps) {
  const router = useRouter();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [chipsCollapsed, setChipsCollapsed] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const chipsRailRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);

  const updateChipsScrollState = () => {
    const el = chipsRailRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    if (chipsCollapsed) return;
    updateChipsScrollState();
    const timer = window.setTimeout(updateChipsScrollState, 150);
    window.addEventListener("resize", updateChipsScrollState);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", updateChipsScrollState);
    };
  }, [chipsCollapsed]);

  const scrollChipsBy = (delta: number) => {
    const el = chipsRailRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: "smooth" });
  };

  const handleLogoTap = () => {
    const now = Date.now();
    if (now - lastTapAtRef.current > TAP_WINDOW_MS) {
      tapCountRef.current = 1;
    } else {
      tapCountRef.current += 1;
    }
    lastTapAtRef.current = now;

    if (tapCountRef.current >= ADMIN_SECRET_TAPS) {
      tapCountRef.current = 0;
      router.push("/admin/login");
      return;
    }

    onBrandClick?.();
  };

  const suggestions = useMemo<SearchSuggestion[]>(
    () => buildSearchSuggestions(allBuildings, value, 6),
    [allBuildings, value]
  );

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1
      );
    } else if (e.key === "Escape") {
      setDropdownOpen(false);
      setHighlightedIndex(-1);
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      const picked = suggestions[highlightedIndex];
      if (picked) {
        onSelectSuggestion(picked.building, picked.primaryText);
        onRouteSuggestion(picked.building);
        setDropdownOpen(false);
        setHighlightedIndex(-1);
      }
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDropdownOpen(false);
    setHighlightedIndex(-1);
    onSubmit(value.trim());
  };

  const hasTyped = value.trim().length > 0;

  return (
    <div className="flex flex-col md:flex-row md:items-center gap-2.5 pointer-events-none">
      {/* 1. Primary Floating Search Pill (Apple Maps / Google Maps style) */}
      <div
        ref={wrapperRef}
        className="relative w-full md:w-[380px] md:shrink-0 pointer-events-auto"
      >
        <form
          onSubmit={handleFormSubmit}
          className="flex items-center h-12 rounded-2xl bg-white/95 backdrop-blur-xl border border-black/[0.08] shadow-[0_2px_10px_rgba(15,23,42,0.08),0_8px_24px_rgba(15,23,42,0.08)] pl-2 pr-2 transition-shadow focus-within:shadow-[0_4px_16px_rgba(15,118,110,0.16),0_10px_28px_rgba(15,23,42,0.10)] focus-within:border-[#0F766E]/40"
        >
          {/* Compact Hospital Logo Emblem (5 quick taps -> /admin/login) */}
          <button
            type="button"
            onClick={handleLogoTap}
            title="โรงพยาบาลสกลนคร"
            aria-label="โรงพยาบาลสกลนคร"
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 hover:bg-slate-100/80 transition-colors cursor-pointer mr-1 select-none"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/sakon-hospital-logo.png"
              alt="รพ.สกลนคร"
              className="w-6 h-6 object-contain"
            />
          </button>

          <Search className="w-4 h-4 text-slate-400 shrink-0 mr-2 pointer-events-none" />

          <input
            type="text"
            value={value}
            onFocus={() => {
              setDropdownOpen(true);
              onFocusSearch?.();
            }}
            onChange={(e) => {
              onChange(e.target.value);
              setDropdownOpen(true);
              setHighlightedIndex(-1);
            }}
            onKeyDown={handleKeyDown}
            placeholder="ค้นหาตึกหรือแผนก..."
            aria-label="ค้นหาอาคารหรือแผนกในโรงพยาบาลสกลนคร"
            aria-expanded={dropdownOpen}
            aria-autocomplete="list"
            autoComplete="off"
            className="flex-1 min-w-0 bg-transparent text-[14.5px] font-medium text-[#0F172A] placeholder:text-slate-400 focus:outline-none"
          />

          {value ? (
            <button
              type="button"
              onClick={() => {
                onClear();
                setHighlightedIndex(-1);
              }}
              aria-label="ล้างคำค้นหา"
              className="w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <span
              title={
                gpsStatus === "ready"
                  ? "GPS พร้อมใช้งาน"
                  : gpsStatus === "locating"
                  ? "กำลังหาพิกัด GPS"
                  : "ใช้พิกัดเริ่มต้น รพ."
              }
              className="flex items-center gap-1.5 pl-2 pr-2 text-[11px] font-semibold text-slate-500 shrink-0 whitespace-nowrap"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  gpsStatus === "ready"
                    ? "bg-emerald-500"
                    : gpsStatus === "locating"
                    ? "bg-amber-400 animate-pulse"
                    : "bg-slate-300"
                }`}
              />
              <span className="hidden sm:inline">รพ.สกลนคร</span>
            </span>
          )}
        </form>

        {/* Live Autocomplete Dropdown */}
        {dropdownOpen && (
          <div
            role="listbox"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-[620] rounded-2xl bg-white/98 backdrop-blur-xl border border-black/[0.08] shadow-[0_14px_38px_rgba(15,23,42,0.16)] overflow-hidden"
          >
            {!hasTyped ? (
              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-slate-400">
                    ค้นหายอดนิยม
                  </span>
                  <button
                    type="button"
                    onClick={() => setDropdownOpen(false)}
                    className="text-[11px] font-medium text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    ปิด
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_SEARCH_TERMS.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => {
                        onChange(term);
                        onSubmit(term);
                        setDropdownOpen(false);
                      }}
                      className="h-8 px-3 rounded-full bg-slate-100/90 hover:bg-teal-50 text-xs font-semibold text-slate-700 hover:text-[#0F766E] transition-colors cursor-pointer"
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            ) : suggestions.length > 0 ? (
              <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100 py-1">
                {suggestions.map((item, idx) => {
                  const badge = classifyBuilding(item.building, categories);
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <li
                      key={item.id}
                      role="option"
                      aria-selected={isHighlighted}
                      className={`flex items-center gap-2 px-3 py-2.5 transition-colors ${
                        isHighlighted ? "bg-teal-50/90" : "hover:bg-slate-50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSuggestion(item.building, item.primaryText);
                          onRouteSuggestion(item.building);
                          setDropdownOpen(false);
                          setHighlightedIndex(-1);
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
                          {item.matchType === "building" ||
                          item.matchType === "fuzzy" ? (
                            <Building2
                              className="w-4 h-4"
                              style={{ color: badge.accentColor }}
                            />
                          ) : (
                            <MapPin
                              className="w-4 h-4"
                              style={{ color: badge.accentColor }}
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-semibold text-[#0F172A] truncate">
                            <HighlightMatch
                              text={item.primaryText}
                              query={value}
                            />
                          </div>
                          {item.secondaryText && (
                            <div className="text-[11.5px] text-slate-500 truncate">
                              {item.secondaryText}
                            </div>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onSelectSuggestion(item.building, item.primaryText);
                          onRouteSuggestion(item.building);
                          setDropdownOpen(false);
                          setHighlightedIndex(-1);
                        }}
                        title="นำทาง"
                        aria-label={`นำทางไป ${item.building.name}`}
                        className="w-8 h-8 rounded-full bg-teal-50 hover:bg-[#0F766E] text-[#0F766E] hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="px-4 py-5 text-center text-xs text-slate-500">
                ไม่พบอาคารหรือแผนกที่ตรงกับ &ldquo;{value.trim()}&rdquo;
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Quick POI Chips Rail (Clean flex row: collapse button shrink-0 + isolated scrollable chip rail) */}
      <div className="w-full md:flex-1 min-w-0 flex items-center gap-2 pointer-events-auto md:mr-14">
        {/* Collapse / Expand Icon Button as separate flex item (never overlaps "ตึกทั้งหมด") */}
        <button
          type="button"
          onClick={() => setChipsCollapsed((prev) => !prev)}
          aria-label={
            chipsCollapsed ? "กางแถบเมนูหมวดด่วน" : "ย่อแถบเมนูหมวดด่วน"
          }
          title={chipsCollapsed ? "กางแถบเมนูหมวดด่วน" : "ย่อแถบเมนูหมวดด่วน"}
          aria-expanded={!chipsCollapsed}
          className="h-9 w-9 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_8px_rgba(15,23,42,0.10)] text-slate-600 hover:text-[#0F766E] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          {chipsCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>

        {!chipsCollapsed && (
          <div className="relative flex-1 min-w-0 flex items-center overflow-hidden">
            {canScrollLeft && (
              <button
                type="button"
                onClick={() => scrollChipsBy(-220)}
                aria-label="เลื่อนแท็บไปทางซ้าย"
                className="hidden md:flex shrink-0 mr-1.5 w-8 h-8 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_8px_rgba(15,23,42,0.14)] text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}

            <div
              ref={chipsRailRef}
              onScroll={updateChipsScrollState}
              onWheel={(e) => {
                const el = chipsRailRef.current;
                if (!el || el.scrollWidth <= el.clientWidth) return;
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  el.scrollLeft += e.deltaY;
                }
              }}
              className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 pr-4 md:pr-1 scroll-smooth"
            >
              {QUICK_POI_CHIPS.map((chip) => {
                const Icon = chip.icon;
                const isActive = activeChipId === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setDropdownOpen(false);
                      onSelectPoiChip(chip);
                    }}
                    className={`h-9 px-3.5 rounded-full text-[12.5px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 border transition-all cursor-pointer shrink-0 ${
                      isActive
                        ? "bg-[#0F766E] border-[#0F766E] text-white shadow-[0_4px_12px_rgba(15,118,110,0.28)]"
                        : "bg-white/94 backdrop-blur-md border-black/[0.07] text-slate-700 shadow-[0_2px_8px_rgba(15,23,42,0.08)] hover:bg-white hover:text-[#0F172A]"
                    }`}
                  >
                    <Icon
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: isActive ? "#FFFFFF" : chip.iconColor }}
                    />
                    <span>{chip.label}</span>
                  </button>
                );
              })}
            </div>

            {canScrollRight && (
              <button
                type="button"
                onClick={() => scrollChipsBy(220)}
                aria-label="เลื่อนแท็บไปทางขวา"
                className="hidden md:flex shrink-0 ml-1.5 w-8 h-8 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_8px_rgba(15,23,42,0.14)] text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
