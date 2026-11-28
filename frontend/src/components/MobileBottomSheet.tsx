"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SheetDetent = "peek" | "half" | "full";

interface MobileBottomSheetProps {
  detent: SheetDetent;
  onChangeDetent: (next: SheetDetent) => void;
  peekHeightPx?: number;
  headerContent: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Draggable 3-detent bottom sheet modeled after iOS Apple Maps / Google Maps.
 * Tracks pointer drags 1:1 with zero transition lag, then snaps smoothly on
 * release using velocity + position thresholds.
 */
export default function MobileBottomSheet({
  detent,
  onChangeDetent,
  peekHeightPx = 108,
  headerContent,
  children,
}: MobileBottomSheetProps) {
  const [viewportH, setViewportH] = useState<number>(800);
  const [dragTranslateY, setDragTranslateY] = useState<number | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    startTranslateY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    moved: boolean;
  }>({
    active: false,
    startY: 0,
    startTranslateY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    moved: false,
  });

  useEffect(() => {
    const updateH = () => setViewportH(window.innerHeight || 800);
    updateH();
    window.addEventListener("resize", updateH);
    return () => window.removeEventListener("resize", updateH);
  }, []);

  // Total sheet height is 88% of viewport; detents are expressed as translateY from fully open
  const fullHeightPx = Math.round(viewportH * 0.88);
  const halfHeightPx = Math.round(viewportH * 0.48);
  const safePeekPx = Math.min(peekHeightPx, halfHeightPx - 40);

  const getTranslateForDetent = useCallback(
    (d: SheetDetent): number => {
      if (d === "full") return 0;
      if (d === "half") return Math.max(0, fullHeightPx - halfHeightPx);
      return Math.max(0, fullHeightPx - safePeekPx);
    },
    [fullHeightPx, halfHeightPx, safePeekPx]
  );

  const currentTranslateY =
    dragTranslateY !== null ? dragTranslateY : getTranslateForDetent(detent);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow interactive buttons inside header to work normally without hijacking clicks
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select")) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    const startT = getTranslateForDetent(detent);
    dragStateRef.current = {
      active: true,
      startY: e.clientY,
      startTranslateY: startT,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      moved: false,
    };
    setDragTranslateY(startT);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;

    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    st.velocityY = (e.clientY - st.lastY) / dt; // px/ms (+ down, - up)
    st.lastY = e.clientY;
    st.lastTime = now;

    const deltaY = e.clientY - st.startY;
    if (Math.abs(deltaY) > 4) st.moved = true;

    const maxT = getTranslateForDetent("peek");
    const rawT = st.startTranslateY + deltaY;
    // Gentle rubber-band resistance past ends
    const clampedT =
      rawT < 0
        ? rawT * 0.18
        : rawT > maxT
        ? maxT + (rawT - maxT) * 0.18
        : rawT;

    setDragTranslateY(clampedT);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;
    st.active = false;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const finalT = dragTranslateY ?? getTranslateForDetent(detent);
    setDragTranslateY(null);

    const tFull = getTranslateForDetent("full");
    const tHalf = getTranslateForDetent("half");
    const tPeek = getTranslateForDetent("peek");

    // Fast flick gesture overrides pure distance
    if (st.velocityY < -0.45) {
      onChangeDetent(detent === "peek" ? "half" : "full");
      return;
    }
    if (st.velocityY > 0.45) {
      onChangeDetent(detent === "full" ? "half" : "peek");
      return;
    }

    // Otherwise snap to nearest detent
    const candidates: { key: SheetDetent; dist: number }[] = [
      { key: "full", dist: Math.abs(finalT - tFull) },
      { key: "half", dist: Math.abs(finalT - tHalf) },
      { key: "peek", dist: Math.abs(finalT - tPeek) },
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    onChangeDetent(candidates[0].key);
  };

  const isDragging = dragTranslateY !== null;

  return (
    <div
      style={{
        height: `${fullHeightPx}px`,
        transform: `translate3d(0, ${Math.round(currentTranslateY)}px, 0)`,
      }}
      className={`fixed inset-x-0 bottom-0 z-[500] md:hidden bg-white/97 backdrop-blur-xl rounded-t-[24px] border-t border-black/[0.08] shadow-[0_-8px_32px_rgba(15,23,42,0.16)] flex flex-col will-change-transform ${
        isDragging
          ? ""
          : "transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
      }`}
    >
      {/* Draggable Handle & Header Region */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{ touchAction: "none" }}
        className="shrink-0 pt-2.5 pb-2 px-4 select-none cursor-grab active:cursor-grabbing"
      >
        <div className="flex justify-center pb-2">
          <button
            type="button"
            onClick={() =>
              onChangeDetent(
                detent === "peek" ? "half" : detent === "half" ? "full" : "peek"
              )
            }
            aria-label="ปรับระดับแผงข้อมูล"
            className="w-10 h-1.5 rounded-full bg-slate-300/90 hover:bg-slate-400 transition-colors cursor-pointer"
          />
        </div>
        {headerContent}
      </div>

      {/* Scrollable Body (only active when half/full so peek stays uncluttered) */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-6 ${
          detent === "peek" ? "opacity-0 pointer-events-none" : "opacity-100"
        } transition-opacity duration-200`}
      >
        {children}
      </div>
    </div>
  );
}
