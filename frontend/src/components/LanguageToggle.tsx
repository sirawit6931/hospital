"use client";

import { useLanguage, type AppLanguage } from "@/contexts/LanguageContext";

const OPTIONS: { id: AppLanguage; label: string; aria: string }[] = [
  { id: "th", label: "ไทย", aria: "เปลี่ยนเป็นภาษาไทย" },
  { id: "en", label: "EN", aria: "Switch to English" },
];

/**
 * Segmented TH | EN capsule toggle. Rendered as its own floating container
 * (place it above the 3D / layers / GPS / compass control stack).
 */
export default function LanguageToggle({ className = "" }: { className?: string }) {
  const { lang, setLang, t } = useLanguage();

  return (
    <div
      role="radiogroup"
      aria-label={t("เลือกภาษา", "Select language")}
      className={`pointer-events-auto inline-flex items-center rounded-full bg-white/95 backdrop-blur-md border border-teal-100 shadow-md p-1 select-none ${className}`}
    >
      {OPTIONS.map((opt) => {
        const active = lang === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.aria}
            title={opt.aria}
            onClick={() => setLang(opt.id)}
            className={`min-w-[34px] md:min-w-[38px] h-7 md:h-8 px-2 md:px-2.5 rounded-full text-[11.5px] md:text-xs font-bold leading-none transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${
              active
                ? "bg-teal-700 text-white shadow-sm"
                : "bg-transparent text-teal-700 hover:bg-teal-50"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
