"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Trash2,
  X,
} from "lucide-react";

export type ConfirmVariant = "danger" | "warning" | "primary";

export interface ConfirmOptions {
  title: string;
  description: string;
  variant?: ConfirmVariant;
  confirmLabel?: string;
  cancelLabel?: string;
  /**
   * Optional async action executed while the confirm button shows a loading
   * spinner. The modal stays open until the promise settles.
   */
  onConfirm?: () => Promise<void> | void;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

const VARIANT_STYLES: Record<
  ConfirmVariant,
  {
    iconWrap: string;
    confirmBtn: string;
    Icon: typeof Trash2;
    defaultConfirmLabel: string;
  }
> = {
  danger: {
    iconWrap: "bg-rose-50 text-[#BE123C] border border-rose-200/80",
    confirmBtn:
      "bg-[#BE123C] hover:bg-rose-800 text-white shadow-sm",
    Icon: Trash2,
    defaultConfirmLabel: "ยืนยันการลบ",
  },
  warning: {
    iconWrap: "bg-amber-50 text-amber-700 border border-amber-200/80",
    confirmBtn:
      "bg-amber-600 hover:bg-amber-700 text-white shadow-sm",
    Icon: AlertTriangle,
    defaultConfirmLabel: "ยืนยันดำเนินการ",
  },
  primary: {
    iconWrap: "bg-teal-50 text-[#0F766E] border border-teal-200/80",
    confirmBtn:
      "bg-[#0F766E] hover:bg-[#115E59] text-white shadow-sm",
    Icon: CheckCircle2,
    defaultConfirmLabel: "ยืนยัน",
  },
};

export function ConfirmDialogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const resolverRef = useRef<((accepted: boolean) => void) | null>(null);

  const closeWithResult = useCallback((accepted: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOptions(null);
    setIsLoading(false);
    resolve?.(accepted);
  }, []);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    // If another dialog was somehow open, cancel it cleanly first
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    setOptions(opts);
    setIsLoading(false);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  // Esc key cancels when not loading
  useEffect(() => {
    if (!options) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isLoading) {
        e.preventDefault();
        closeWithResult(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [options, isLoading, closeWithResult]);

  const handleConfirmClick = async () => {
    if (!options || isLoading) return;
    if (options.onConfirm) {
      setIsLoading(true);
      try {
        await options.onConfirm();
        closeWithResult(true);
      } catch {
        // Caller handles error toast; close dialog cleanly
        closeWithResult(false);
      }
      return;
    }
    closeWithResult(true);
  };

  const variant: ConfirmVariant = options?.variant ?? "danger";
  const style = VARIANT_STYLES[variant];
  const Icon = style.Icon;

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}

      {options && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          aria-describedby="confirm-dialog-desc"
          className="fixed inset-0 z-[1400] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => {
            if (!isLoading) closeWithResult(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${style.iconWrap}`}
              >
                <Icon className="w-5 h-5" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h3
                    id="confirm-dialog-title"
                    className="font-heading text-base font-bold text-[#0F172A] leading-snug"
                  >
                    {options.title}
                  </h3>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => closeWithResult(false)}
                    aria-label="ปิดหน้าต่างยืนยัน"
                    className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p
                  id="confirm-dialog-desc"
                  className="text-sm text-slate-600 mt-1.5 leading-relaxed whitespace-pre-line"
                >
                  {options.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => closeWithResult(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-sm font-semibold text-slate-700 transition-colors cursor-pointer"
              >
                {options.cancelLabel || "ยกเลิก"}
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={handleConfirmClick}
                className={`min-h-[40px] px-4 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors cursor-pointer ${style.confirmBtn}`}
              >
                {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{options.confirmLabel || style.defaultConfirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used within ConfirmDialogProvider");
  }
  return ctx.confirm;
}
