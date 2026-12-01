"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Info,
  Megaphone,
  X,
} from "lucide-react";
import type { Announcement } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { getAnnouncementText } from "@/lib/hospitalTranslations";

const DISMISSED_STORAGE_KEY = "sakon_nav_dismissed_announcements_v1";
const SEEN_STORAGE_KEY = "sakon_nav_seen_announcements_v1";

function loadIdSet(storage: "session" | "local", key: string): Set<number> {
  if (typeof window === "undefined") return new Set();
  try {
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    const raw = store.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    );
  } catch {
    return new Set();
  }
}

function saveIdSet(storage: "session" | "local", key: string, ids: Set<number>) {
  if (typeof window === "undefined") return;
  try {
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    store.setItem(key, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

interface AnnouncementBannerProps {
  announcements: Announcement[];
  compact?: boolean;
  floating?: boolean;
}

function isAnnouncementActiveNow(item: Announcement): boolean {
  if (!item.is_active) return false;
  if (!item.expires_at) return true;
  const expMs = Date.parse(item.expires_at);
  if (Number.isNaN(expMs)) return true;
  return expMs > Date.now();
}

export default function AnnouncementBanner({
  announcements,
  compact = false,
  floating = false,
}: AnnouncementBannerProps) {
  const { lang, t } = useLanguage();
  const [dismissedIds, setDismissedIds] = useState<Set<number>>(() =>
    loadIdSet("session", DISMISSED_STORAGE_KEY)
  );
  const [seenIds, setSeenIds] = useState<Set<number>>(() =>
    loadIdSet("local", SEEN_STORAGE_KEY)
  );
  const [currentIdx, setCurrentIdx] = useState(0);

  useEffect(() => {
    setDismissedIds(loadIdSet("session", DISMISSED_STORAGE_KEY));
    setSeenIds(loadIdSet("local", SEEN_STORAGE_KEY));
  }, []);

  const activeList = announcements.filter((a) => isAnnouncementActiveNow(a));
  const visible = activeList.filter((a) => !dismissedIds.has(a.id));
  const safeIdx = visible.length > 0 ? currentIdx % visible.length : 0;
  const active = visible.length > 0 ? visible[safeIdx] : null;
  const activeId = active?.id ?? null;

  // Mark currently displayed announcement as seen/read automatically
  useEffect(() => {
    if (activeId === null) return;
    setSeenIds((prev) => {
      if (prev.has(activeId)) return prev;
      const next = new Set(prev);
      next.add(activeId);
      saveIdSet("local", SEEN_STORAGE_KEY, next);
      return next;
    });
  }, [activeId]);

  if (activeList.length === 0) return null;

  const hasUnread = activeList.some((a) => !seenIds.has(a.id));

  const handleReopen = () => {
    const empty = new Set<number>();
    setDismissedIds(empty);
    saveIdSet("session", DISMISSED_STORAGE_KEY, empty);
    // Open directly to the first unread announcement (if any), else index 0
    const firstUnreadIdx = activeList.findIndex((a) => !seenIds.has(a.id));
    setCurrentIdx(firstUnreadIdx >= 0 ? firstUnreadIdx : 0);
  };

  if (visible.length === 0 || !active) {
    if (!floating) return null;
    return (
      <button
        type="button"
        onClick={handleReopen}
        aria-label={t("เปิดดูประกาศโรงพยาบาล", "Show hospital announcements")}
        title={t("คลิกเพื่อดูประกาศโรงพยาบาล", "Click to view hospital announcements")}
        className="pointer-events-auto relative h-9 px-3.5 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_10px_rgba(15,23,42,0.10)] text-xs font-bold text-[#0F172A] hover:text-[#0F766E] inline-flex items-center gap-2 transition-colors cursor-pointer"
      >
        <Megaphone
          className={`w-3.5 h-3.5 shrink-0 ${
            hasUnread ? "text-[#BE123C]" : "text-[#0F766E]"
          }`}
        />
        <span>{t("ประกาศ", "Notices")}</span>
        {hasUnread && (
          <span
            aria-label={t("มีประกาศที่ยังไม่ได้อ่าน", "Unread announcements")}
            className="w-2.5 h-2.5 rounded-full bg-[#DC2626] ring-2 ring-rose-100 shrink-0"
          />
        )}
      </button>
    );
  }

  const { title: activeTitle, message: activeMessage } = getAnnouncementText(
    active,
    lang
  );
  const level = (active.level || "info").toLowerCase();

  const palette =
    level === "urgent" || level === "danger" || level === "error"
      ? {
          wrap: "bg-[#FFE4E6] border-rose-200 text-[#9F1239]",
          iconBg: "bg-[#BE123C] text-white",
          badge: "bg-white/80 text-[#BE123C] border-rose-200",
          btn: "hover:bg-rose-200/70 text-[#9F1239]",
          Icon: AlertTriangle,
        }
      : level === "warning"
      ? {
          wrap: "bg-amber-50 border-amber-200 text-amber-950",
          iconBg: "bg-amber-500 text-white",
          badge: "bg-white/80 text-amber-800 border-amber-200",
          btn: "hover:bg-amber-200/60 text-amber-900",
          Icon: Megaphone,
        }
      : {
          wrap: "bg-teal-50 border-teal-200 text-[#0F172A]",
          iconBg: "bg-[#0F766E] text-white",
          badge: "bg-white/80 text-[#0F766E] border-teal-200",
          btn: "hover:bg-teal-200/60 text-[#0F766E]",
          Icon: Info,
        };

  const LevelIcon = palette.Icon;

  const handleDismiss = () => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      // Dismiss all currently visible announcements when user taps X so banner closes immediately
      for (const item of visible) {
        next.add(item.id);
      }
      saveIdSet("session", DISMISSED_STORAGE_KEY, next);
      return next;
    });
    setCurrentIdx(0);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        floating
          ? "pointer-events-auto rounded-2xl bg-white/94 backdrop-blur-xl border border-black/[0.08] shadow-[0_4px_18px_rgba(15,23,42,0.10)] px-3 py-2.5 text-[#0F172A]"
          : `shrink-0 border-b ${palette.wrap} ${
              compact ? "px-3 py-2" : "px-4 py-2.5"
            }`
      }
    >
      <div className="flex items-start gap-2.5">
        <div
          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 shadow-xs ${palette.iconBg}`}
        >
          <LevelIcon className="w-4 h-4" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-heading text-xs sm:text-[13px] font-bold leading-snug">
              {activeTitle}
            </p>
            {visible.length > 1 && (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border ${palette.badge}`}
              >
                {safeIdx + 1}/{visible.length}
              </span>
            )}
          </div>
          {activeMessage && (
            <p className="text-xs opacity-90 leading-relaxed mt-0.5">
              {activeMessage}
            </p>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {visible.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  setCurrentIdx(
                    (prev) => (prev - 1 + visible.length) % visible.length
                  )
                }
                aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${palette.btn}`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setCurrentIdx((prev) => (prev + 1) % visible.length)
                }
                aria-label={t("ประกาศถัดไป", "Next announcement")}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${palette.btn}`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t("ปิดประกาศนี้ชั่วคราว", "Dismiss announcement")}
            title={t("ปิดประกาศนี้ชั่วคราว", "Dismiss announcement")}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${palette.btn}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
