"use client";

import { MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";

function formatPhone(phone: string | null | undefined): string {
  const digits = (phone || "").replace(/\D/g, "").slice(-10);
  return digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : "no valid number";
}

/**
 * Desk checkbox for sending a report or ECG PDF straight to the patient's WhatsApp.
 * Shows the exact number so staff can check it with the patient before the file goes out.
 */
export function WhatsAppPdfToggle({
  checked,
  onChange,
  phone,
  whatsappOptIn,
  what,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  phone: string | null | undefined;
  whatsappOptIn: boolean | null | undefined;
  /** e.g. "lab report" or "ECG" */
  what: string;
  className?: string;
}) {
  if (whatsappOptIn === false) {
    return (
      <p className={cn("flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] text-muted-foreground", className)}>
        <MessageCircle className="mt-0.5 size-3.5 shrink-0" />
        This patient turned off WhatsApp updates, so nothing will be sent on WhatsApp.
      </p>
    );
  }

  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-950",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-3.5 accent-[#014C5E]"
      />
      <span>
        <span className="font-semibold">
          Send the {what} PDF to WhatsApp {formatPhone(phone)}
        </span>
        <span className="mt-0.5 block text-[11px] text-emerald-800">
          Check this number with the patient: the file goes to whoever uses it. Untick to send only a secure link.
        </span>
      </span>
    </label>
  );
}
