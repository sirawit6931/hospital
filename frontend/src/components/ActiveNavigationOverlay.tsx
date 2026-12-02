"use client";

import { memo } from "react";
import {
  ArrowUp,
  CheckCircle2,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Footprints,
  Loader2,
  LocateFixed,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { MapNode } from "@/lib/api";
import type {
  ActiveNavigationProgress,
  NavDirectionKind,
} from "@/lib/navigation";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistance,
  formatMinutes,
  getBuildingName,
  translatePlaceName,
} from "@/lib/hospitalTranslations";

interface ActiveNavigationOverlayProps {
  targetName: string;
  targetBuilding?: Pick<MapNode, "name" | "id"> | null;
  navProgress: ActiveNavigationProgress;
  offPathDistanceM?: number;
  isAutoRerouting: boolean;
  followUser: boolean;
  voiceEnabled: boolean;
  isSimulatingWalk: boolean;
  onRecenter: () => void;
  onToggleVoice: () => void;
  onToggleSimulateWalk: () => void;
  onEndNavigation: () => void;
}

function DirectionIcon({
  kind,
  className = "w-7 h-7",
}: {
  kind: NavDirectionKind;
  className?: string;
}) {
  switch (kind) {
    case "left":
      return <CornerUpLeft className={className} strokeWidth={2.5} />;
    case "right":
      return <CornerUpRight className={className} strokeWidth={2.5} />;
    case "arrive":
      return <Flag className={className} strokeWidth={2.4} />;
    default:
      return <ArrowUp className={className} strokeWidth={2.5} />;
  }
}

function formatArrivalClock(remainingMinutes: number): string {
  const etaDate = new Date(Date.now() + Math.max(1, remainingMinutes) * 60000);
  const hh = String(etaDate.getHours()).padStart(2, "0");
  const mm = String(etaDate.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function ActiveNavigationOverlay({
  targetName,
  targetBuilding = null,
  navProgress,
  offPathDistanceM = 0,
  isAutoRerouting,
  followUser,
  voiceEnabled,
  isSimulatingWalk,
  onRecenter,
  onToggleVoice,
  onToggleSimulateWalk,
  onEndNavigation,
}: ActiveNavigationOverlayProps) {
  const { lang, t } = useLanguage();

  const {
    activeStep,
    nextStep,
    distanceToNextTurnM,
    remainingDistanceM,
    remainingMinutes,
    hasArrived,
  } = navProgress;

  const displayTargetName = targetBuilding
    ? getBuildingName(targetBuilding, lang)
    : translatePlaceName(targetName, lang);

  const showUpcomingTurn =
    !hasArrived &&
    nextStep &&
    nextStep.direction !== "arrive" &&
    distanceToNextTurnM <= 20;

  const bannerDirection: NavDirectionKind = hasArrived
    ? "arrive"
    : showUpcomingTurn && nextStep
    ? nextStep.direction
    : activeStep.direction;

  const nextTurnDist = Math.max(1, distanceToNextTurnM);
  const bannerHeadline = hasArrived
    ? t("ถึงจุดหมายแล้ว", "You have arrived")
    : t(
        `อีก ${formatDistance(nextTurnDist, "th")}`,
        `In ${formatDistance(nextTurnDist, "en")}`
      );

  const bannerInstruction = hasArrived
    ? displayTargetName
    : showUpcomingTurn && nextStep
    ? nextStep.instruction
    : activeStep.instruction;

  const arrivalTimeText = formatArrivalClock(remainingMinutes);

  return (
    <>
      {/* 1. Top Turn-by-Turn Banner (Solid surface during WebGL navigation for high GPU FPS) */}
      <div className="fixed top-3 left-3 right-3 z-[540] flex justify-center pointer-events-none">
        <div className="pointer-events-auto w-full max-w-[460px] rounded-[20px] bg-[#0B5C56] text-white shadow-[0_10px_32px_rgba(15,23,42,0.28)] border border-white/15 overflow-hidden">
          <div className="px-4 py-3.5 flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/14 flex items-center justify-center shrink-0">
              {hasArrived ? (
                <CheckCircle2 className="w-7 h-7 text-emerald-200" />
              ) : (
                <DirectionIcon
                  kind={bannerDirection}
                  className="w-7 h-7 text-white"
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-heading text-[22px] sm:text-2xl font-bold leading-tight tracking-tight tabular-nums">
                {bannerHeadline}
              </div>
              <p className="text-[14px] font-medium text-teal-50/95 leading-snug mt-0.5 line-clamp-2">
                {bannerInstruction}
              </p>
            </div>
          </div>

          {isAutoRerouting ? (
            <div className="bg-[#084440] px-4 py-2 text-xs font-semibold text-teal-100 flex items-center gap-2 border-t border-white/10">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300 shrink-0" />
              <span className="truncate">
                {t("กำลังคำนวณเส้นทางใหม่...", "Recalculating route...")}
              </span>
            </div>
          ) : !hasArrived && !isSimulatingWalk && offPathDistanceM >= 8 ? (
            <div className="bg-[#094D47] px-4 py-2 text-xs font-semibold text-sky-100 flex items-center gap-2 border-t border-white/10">
              <Footprints className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              <span className="truncate">
                {t(
                  `เดินตามเส้นประเข้าสู่ทางเดินหลักอีก ${formatDistance(Math.round(offPathDistanceM), "th")}`,
                  `Follow dashed line ${formatDistance(Math.round(offPathDistanceM), "en")} to join walkway`
                )}
              </span>
            </div>
          ) : (
            !hasArrived &&
            nextStep && (
              <div className="bg-[#084440] px-4 py-2 text-xs font-medium text-teal-100/95 flex items-center gap-2 border-t border-white/10">
                <span className="text-teal-200/80 shrink-0 whitespace-nowrap">
                  {t("ถัดไป", "Next")}
                </span>
                <DirectionIcon
                  kind={nextStep.direction}
                  className="w-3.5 h-3.5 text-white shrink-0"
                />
                <span className="truncate font-semibold">{nextStep.title}</span>
              </div>
            )
          )}
        </div>
      </div>

      {/* 2. Floating Recenter Pill (appears only when user pans away) */}
      {!followUser && (
        <div className="fixed bottom-[94px] left-4 z-[540]">
          <button
            type="button"
            onClick={onRecenter}
            title={t("ปรับกึ่งกลาง", "Recenter")}
            aria-label={t("ปรับกึ่งกลาง", "Recenter")}
            className="h-10 px-4 rounded-full bg-white/95 border border-black/[0.08] shadow-[0_6px_20px_rgba(15,23,42,0.16)] hover:bg-white text-[#0F766E] text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            <LocateFixed className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">
              {t("ปรับกึ่งกลาง", "Recenter")}
            </span>
          </button>
        </div>
      )}

      {/* 3. Bottom ETA & Controls Bar (Solid surface to avoid WebGL backdrop-blur GPU overhead) */}
      <div className="fixed bottom-4 left-3 right-3 z-[540] flex justify-center pointer-events-none">
        <div className="pointer-events-auto w-full max-w-[460px] rounded-[22px] bg-white/95 border border-black/[0.08] shadow-[0_10px_36px_rgba(15,23,42,0.20)] px-4 py-3 flex items-center justify-between gap-3">
          {/* ETA + Distance + Arrival Clock */}
          <div className="min-w-0">
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="font-heading text-[22px] font-bold text-[#0F766E] leading-none tabular-nums whitespace-nowrap shrink-0">
                {hasArrived
                  ? t("ถึงแล้ว", "Arrived")
                  : formatMinutes(remainingMinutes, lang)}
              </span>
              <span className="text-xs font-semibold text-slate-500 tabular-nums truncate">
                {hasArrived
                  ? formatDistance(0, lang)
                  : t(
                      `${formatDistance(remainingDistanceM, "th")} · ถึง ${arrivalTimeText}`,
                      `${formatDistance(remainingDistanceM, "en")} · ETA ${arrivalTimeText}`
                    )}
              </span>
            </div>
            <p className="text-xs font-medium text-slate-600 truncate mt-1 max-w-[170px] sm:max-w-[215px]">
              {displayTargetName}
            </p>
          </div>

          {/* Compact Native Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleSimulateWalk}
              title={
                isSimulatingWalk
                  ? t("หยุดจำลองการเดิน", "Stop walking simulation")
                  : t("จำลองเดินตามเส้นทาง", "Simulate walking along route")
              }
              aria-label={
                isSimulatingWalk
                  ? t("หยุดจำลองการเดิน", "Stop walking simulation")
                  : t("จำลองเดินตามเส้นทาง", "Simulate walking along route")
              }
              className={`h-10 px-3 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                isSimulatingWalk
                  ? "bg-amber-500 border-amber-500 text-white hover:bg-amber-600"
                  : "bg-slate-100/90 border-transparent text-slate-700 hover:bg-slate-200/80"
              }`}
            >
              {isSimulatingWalk ? (
                <>
                  <Pause className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">
                    {t("หยุด", "Pause")}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline whitespace-nowrap">
                    {t("จำลองเดิน", "Simulate")}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleVoice}
              title={
                voiceEnabled
                  ? t("ปิดเสียงนำทาง", "Mute voice guidance")
                  : t("เปิดเสียงนำทาง", "Enable voice guidance")
              }
              aria-label={
                voiceEnabled
                  ? t("ปิดเสียงนำทาง", "Mute voice guidance")
                  : t("เปิดเสียงนำทาง", "Enable voice guidance")
              }
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                voiceEnabled
                  ? "bg-teal-50 text-[#0F766E] hover:bg-teal-100"
                  : "bg-slate-100 text-slate-500 hover:bg-slate-200"
              }`}
            >
              {voiceEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={onEndNavigation}
              title={t("สิ้นสุดการนำทาง", "End navigation")}
              aria-label={t("สิ้นสุดการนำทาง", "End navigation")}
              className="h-10 px-4 rounded-full bg-[#DC2626] hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              <X className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap">{t("สิ้นสุด", "End")}</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

export default memo(ActiveNavigationOverlay);
