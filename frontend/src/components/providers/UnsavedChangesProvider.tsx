"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useConfirm } from "./ConfirmDialogProvider";

export interface UnsavedGuardConfig {
  isDirty: boolean;
  title?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

export interface UnsavedChangeDetail {
  title: string;
  description: string;
}

interface UnsavedChangesContextValue {
  hasUnsavedChanges: boolean;
  setGuard: (key: string, config: UnsavedGuardConfig) => void;
  clearGuard: (key: string) => void;
  getUnsavedChangeDetails: () => UnsavedChangeDetail[];
  confirmLeaveIfDirty: () => Promise<boolean>;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue | null>(
  null
);

export function UnsavedChangesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const confirm = useConfirm();
  const guardsRef = useRef<Map<string, UnsavedGuardConfig>>(new Map());
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const recompute = useCallback(() => {
    let dirty = false;
    for (const cfg of guardsRef.current.values()) {
      if (cfg.isDirty) {
        dirty = true;
        break;
      }
    }
    setHasUnsavedChanges(dirty);
  }, []);

  const setGuard = useCallback(
    (key: string, config: UnsavedGuardConfig) => {
      if (config.isDirty) {
        guardsRef.current.set(key, config);
      } else {
        guardsRef.current.delete(key);
      }
      recompute();
    },
    [recompute]
  );

  const clearGuard = useCallback(
    (key: string) => {
      if (guardsRef.current.delete(key)) {
        recompute();
      }
    },
    [recompute]
  );

  const getUnsavedChangeDetails = useCallback((): UnsavedChangeDetail[] => {
    return Array.from(guardsRef.current.values())
      .filter((config) => config.isDirty)
      .map((config) => ({
        title: config.title || "มีข้อมูลที่ยังไม่ได้บันทึก",
        description:
          config.description ||
          "มีการแก้ไขข้อมูลค้างอยู่ ซึ่งจะสูญหายหากออกจากระบบ",
      }));
  }, []);

  // Native browser tab close / reload protection
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const confirmLeaveIfDirty = useCallback(async (): Promise<boolean> => {
    let activeGuard: UnsavedGuardConfig | null = null;
    for (const cfg of guardsRef.current.values()) {
      if (cfg.isDirty) {
        activeGuard = cfg;
        break;
      }
    }
    if (!activeGuard) return true;

    return confirm({
      variant: "warning",
      title: activeGuard.title || "มีข้อมูลที่ยังไม่ได้บันทึก",
      description:
        activeGuard.description ||
        "หากออกจากหน้านี้ตอนนี้ ข้อมูลที่แก้ไขค้างไว้จะสูญหาย ต้องการออกโดยไม่บันทึกใช่หรือไม่?",
      confirmLabel: activeGuard.confirmLabel || "ออกโดยไม่บันทึก",
      cancelLabel: activeGuard.cancelLabel || "อยู่หน้านี้ต่อ",
    });
  }, [confirm]);

  return (
    <UnsavedChangesContext.Provider
      value={{
        hasUnsavedChanges,
        setGuard,
        clearGuard,
        getUnsavedChangeDetails,
        confirmLeaveIfDirty,
      }}
    >
      {children}
    </UnsavedChangesContext.Provider>
  );
}

export function useUnsavedChanges() {
  const ctx = useContext(UnsavedChangesContext);
  if (!ctx) {
    throw new Error(
      "useUnsavedChanges must be used within UnsavedChangesProvider"
    );
  }
  return ctx;
}

/**
 * Registers an active unsaved-changes guard for the lifetime of a component.
 * Automatically activates `window.beforeunload` and Admin Sidebar navigation prompts.
 */
export function useUnsavedGuard(key: string, config: UnsavedGuardConfig) {
  const { setGuard, clearGuard } = useUnsavedChanges();

  useEffect(() => {
    setGuard(key, config);
  }, [
    key,
    config.isDirty,
    config.title,
    config.description,
    config.confirmLabel,
    config.cancelLabel,
    setGuard,
  ]);

  useEffect(() => {
    return () => clearGuard(key);
  }, [key, clearGuard]);
}
