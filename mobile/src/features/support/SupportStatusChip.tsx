import { supportStatusLabel } from "@/api/support";
import { StatusChip, type ChipTone } from "@/ui";

const TONES: Record<string, ChipTone> = {
  submitted: "info",
  in_progress: "accent",
  waiting_for_user: "warning",
  resolved: "success",
  closed: "neutral",
};

/** Humanised support status (web: pages-support-status). */
export function SupportStatusChip({ status }: { status: string }) {
  return <StatusChip label={supportStatusLabel(status)} tone={TONES[status] ?? "neutral"} />;
}
