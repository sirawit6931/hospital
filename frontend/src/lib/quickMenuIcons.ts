import {
  Accessibility,
  Activity,
  Ambulance,
  Baby,
  Building2,
  Car,
  Cross,
  FlaskConical,
  Headphones,
  HeartPulse,
  Info,
  MapPin,
  Pill,
  Stethoscope,
  Syringe,
  type LucideIcon,
} from "lucide-react";

export interface QuickMenuIconOption {
  name: string;
  label: string;
  icon: LucideIcon;
}

export const QUICK_MENU_ICON_OPTIONS: QuickMenuIconOption[] = [
  { name: "HeartPulse", label: "ฉุกเฉิน / หัวใจ", icon: HeartPulse },
  { name: "Stethoscope", label: "ตรวจโรค / OPD", icon: Stethoscope },
  { name: "Pill", label: "รับยา / เภสัช", icon: Pill },
  { name: "Activity", label: "ตรวจ / รังสี", icon: Activity },
  { name: "Baby", label: "เด็ก / สูติฯ", icon: Baby },
  { name: "Building2", label: "อาคาร", icon: Building2 },
  { name: "Syringe", label: "ฉีดยา / วัคซีน", icon: Syringe },
  { name: "Cross", label: "การแพทย์", icon: Cross },
  { name: "Ambulance", label: "รถพยาบาล", icon: Ambulance },
  { name: "FlaskConical", label: "ห้องแล็บ / วิจัย", icon: FlaskConical },
  { name: "Accessibility", label: "รถเข็น / กายภาพ", icon: Accessibility },
  { name: "Car", label: "ที่จอดรถ", icon: Car },
  { name: "Info", label: "ประชาสัมพันธ์", icon: Info },
  { name: "Headphones", label: "จุดบริการ", icon: Headphones },
  { name: "MapPin", label: "จุดสำคัญ", icon: MapPin },
];

export const QUICK_MENU_ICON_MAP: Record<string, LucideIcon> =
  QUICK_MENU_ICON_OPTIONS.reduce<Record<string, LucideIcon>>((acc, item) => {
    acc[item.name] = item.icon;
    return acc;
  }, {});

export function getQuickMenuIcon(iconName: string | null | undefined): LucideIcon {
  if (!iconName) return Building2;
  return QUICK_MENU_ICON_MAP[iconName] || Building2;
}

export const QUICK_MENU_COLOR_PRESETS: { hex: string; label: string }[] = [
  { hex: "#BE123C", label: "แดงฉุกเฉิน" },
  { hex: "#0F766E", label: "เขียวโรงพยาบาล" },
  { hex: "#2563EB", label: "น้ำเงิน" },
  { hex: "#047857", label: "เขียวมรกต" },
  { hex: "#9F1239", label: "ชมพูเข้ม" },
  { hex: "#D97706", label: "ส้มอำพัน" },
  { hex: "#7C3AED", label: "ม่วง" },
  { hex: "#0284C7", label: "ฟ้า" },
  { hex: "#475569", label: "เทาเข้ม" },
];
