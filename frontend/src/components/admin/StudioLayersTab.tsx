"use client";

import React, { useMemo } from "react";
import {
  Box,
  Eye,
  EyeOff,
  Lock,
  Search,
  Sparkles,
  Unlock,
  X,
} from "lucide-react";

export interface StudioLayerItem {
  id: string;
  name: string;
  kind: "building" | "custom_building" | "element";
  subLabel: string;
  color: string;
  hidden: boolean;
}

interface StudioLayersTabProps {
  layers: StudioLayerItem[];
  selectedId: string | null;
  lockedIds: Set<string>;
  search: string;
  onSearchChange: (q: string) => void;
  onSelect: (layer: StudioLayerItem) => void;
  onToggleHidden: (layer: StudioLayerItem) => void;
  onToggleLock: (id: string) => void;
}

const StudioLayersTab = React.memo(function StudioLayersTab({
  layers,
  selectedId,
  lockedIds,
  search,
  onSearchChange,
  onSelect,
  onToggleHidden,
  onToggleLock,
}: StudioLayersTabProps) {
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return layers;
    return layers.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.subLabel.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
    );
  }, [layers, search]);

  return (
    <div className="space-y-2.5">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="ค้นหาเลเยอร์ตึก / องค์ประกอบ..."
          className="w-full h-8 pl-8 pr-7 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0F766E] text-xs text-slate-800 focus:outline-none"
        />
        {search && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded hover:bg-slate-200 text-slate-400 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 px-0.5">
        <span>ทั้งหมด {filtered.length} รายการ</span>
        <span>ล็อกไว้ {lockedIds.size}</span>
      </div>

      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            ไม่พบเลเยอร์ที่ตรงกับคำค้นหา
          </div>
        ) : (
          filtered.map((layer) => {
            const isSelected = selectedId === layer.id;
            const isLocked = lockedIds.has(layer.id);
            return (
              <div
                key={layer.id}
                className={`flex items-center gap-1.5 px-2.5 py-2 transition-colors ${
                  isSelected
                    ? "bg-teal-50/90"
                    : layer.hidden
                      ? "bg-slate-50/80 opacity-65"
                      : "hover:bg-slate-50"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(layer)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                    style={{ backgroundColor: layer.color || "#64748B" }}
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs font-bold truncate ${
                        isSelected
                          ? "text-[#0F766E]"
                          : layer.hidden
                            ? "text-slate-400 line-through"
                            : "text-slate-800"
                      }`}
                    >
                      {layer.name}
                    </p>
                    <p className="text-[10px] text-slate-500 truncate inline-flex items-center gap-1">
                      {layer.kind === "element" ? (
                        <Sparkles className="w-2.5 h-2.5 shrink-0" />
                      ) : (
                        <Box className="w-2.5 h-2.5 shrink-0" />
                      )}
                      <span>{layer.subLabel}</span>
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleHidden(layer)}
                  title={layer.hidden ? "แสดงเลเยอร์นี้" : "ซ่อนเลเยอร์นี้"}
                  aria-label={layer.hidden ? "แสดงเลเยอร์นี้" : "ซ่อนเลเยอร์นี้"}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    layer.hidden
                      ? "bg-slate-200/80 text-slate-500 hover:bg-slate-300"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  }`}
                >
                  {layer.hidden ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLock(layer.id)}
                  title={
                    isLocked
                      ? "ปลดล็อก (ให้ลากและแก้ไขได้)"
                      : "ล็อกกันเผลอลาก / กันลบ"
                  }
                  aria-label={isLocked ? "ปลดล็อก" : "ล็อก"}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    isLocked
                      ? "bg-amber-100 text-amber-800 hover:bg-amber-200"
                      : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  }`}
                >
                  {isLocked ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});

export default StudioLayersTab;
