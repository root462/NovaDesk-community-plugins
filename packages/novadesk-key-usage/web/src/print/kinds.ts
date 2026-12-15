// The printouts, in the order the menu and the dialog list them.
import { Award, CalendarDays, FileText, HeartPulse, Plane, ReceiptText, Sparkles, type LucideIcon } from "lucide-react";
import type { Words } from "@/lib/i18n";
import type { Kind } from "./draw";

export const KINDS: { kind: Kind; icon: LucideIcon; label: (w: Words) => string; hint: (w: Words) => string; width: number }[] = [
  { kind: "receipt", icon: ReceiptText, label: (w) => w.receipt, hint: (w) => w.receiptHint, width: 380 },
  { kind: "bill", icon: FileText, label: (w) => w.bill, hint: (w) => w.billHint, width: 600 },
  { kind: "card", icon: Sparkles, label: (w) => w.card, hint: (w) => w.cardHint, width: 420 },
  { kind: "pass", icon: Plane, label: (w) => w.pass, hint: (w) => w.passHint, width: 620 },
  { kind: "health", icon: HeartPulse, label: (w) => w.health, hint: (w) => w.healthHint, width: 560 },
  { kind: "award", icon: Award, label: (w) => w.award, hint: (w) => w.awardHint, width: 620 },
  { kind: "calendar", icon: CalendarDays, label: (w) => w.calendarPrint, hint: (w) => w.calendarHint, width: 600 },
];
