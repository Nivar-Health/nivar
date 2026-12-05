"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  Loader2,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Undo2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Panel, SearchInput, TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_BASE, ApiError, api, errorMessage, qs, tokenStore } from "@/lib/api";
import {
  CAMP_PAYMENT_METHOD_LABELS,
  type AdminCampRegistrationDto,
  type CampPaymentMethod,
  type CampPaymentReconciliationSummaryDto,
} from "@/lib/camp-types";
import { useSocketEvent } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { campReceiptApiPath, campReceiptFilename, isCampReceiptAvailable } from "@/lib/receipt-pdf";
import { cn } from "@/lib/utils";

async function freshAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

type LedgerFilter = "all" | "unverified" | "verified" | "unpaid" | "waived";

interface PaymentsResponse {
  summary: CampPaymentReconciliationSummaryDto;
  rows: AdminCampRegistrationDto[];
  totalRows: number;
}

/** PATCH result: whether approving this payment sent the resident their receipt. */
type ReceiptDispatch = "sending" | "already_sent" | "no_contact" | null;

interface PaymentPatchResponse {
  receipt?: ReceiptDispatch;
}

function receiptToastDescription(receipt: ReceiptDispatch | undefined): string | undefined {
  if (receipt === "sending") return "Receipt sent to the resident by email and in their Nivar app.";
  if (receipt === "no_contact") return "No email or app account on file: download the receipt from this row to share it.";
  return undefined;
}

async function downloadReceiptPdf(reg: AdminCampRegistrationDto): Promise<void> {
  const token = await freshAccessToken();
  const res = await fetch(`${API_BASE}${campReceiptApiPath(reg.id)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    cache: "no-store",
  });
  if (!res.ok) throw new ApiError(res.status, `Receipt download failed (${res.status})`);
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = href;
  a.download = campReceiptFilename(reg.bookingCode);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 5_000);
}

const ALL_METHODS: CampPaymentMethod[] = ["upi", "bank_transfer", "cash", "card", "netbanking"];

export function CampPaymentsTab({
  campId,
  onStatsMutated,
}: {
  campId: string;
  onStatsMutated?: () => void;
}) {
  const [summary, setSummary] = useState<CampPaymentReconciliationSummaryDto | null>(null);
  const [rows, setRows] = useState<AdminCampRegistrationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<LedgerFilter>("all");
  const [methodFilter, setMethodFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [receiptBusyId, setReceiptBusyId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Record payment modal
  const [recordTarget, setRecordTarget] = useState<AdminCampRegistrationDto | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const query = qs({
          status: statusFilter !== "all" ? statusFilter : undefined,
          method: methodFilter !== "all" ? methodFilter : undefined,
          q: searchText.trim() || undefined,
        });
        const res = await api.get<PaymentsResponse>(`/admin/camps/${campId}/payments${query}`);
        setSummary(res.summary);
        setRows(res.rows ?? []);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [campId, statusFilter, methodFilter, searchText],
  );

  useEffect(() => {
    const t = window.setTimeout(() => void load(false), 100);
    return () => window.clearTimeout(t);
  }, [load]);

  useSocketEvent("camp:updated", () => {
    void load(true);
  });

  const handleToggleBankVerified = async (reg: AdminCampRegistrationDto) => {
    setBusyId(reg.id);
    try {
      const action = reg.bankReceivedVerified ? "unverify_bank" : "verify_bank";
      const res = await api.patch<PaymentPatchResponse>(`/admin/camps/${campId}/payments`, {
        registrationId: reg.id,
        action,
      });
      toast.success(
        action === "verify_bank"
          ? `Bank receipt confirmed for ${reg.bookingCode}`
          : `Bank verification cleared for ${reg.bookingCode}`,
        { description: receiptToastDescription(res?.receipt) },
      );
      await load(true);
      onStatsMutated?.();
    } catch (err) {
      toast.error("Could not update bank verification", { description: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadReceipt = async (reg: AdminCampRegistrationDto) => {
    setReceiptBusyId(reg.id);
    try {
      await downloadReceiptPdf(reg);
    } catch (err) {
      toast.error("Could not download receipt", { description: errorMessage(err) });
    } finally {
      setReceiptBusyId(null);
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const query = qs({
        format: "csv",
        status: statusFilter !== "all" ? statusFilter : undefined,
        method: methodFilter !== "all" ? methodFilter : undefined,
        q: searchText.trim() || undefined,
      });
      const token = await freshAccessToken();
      const res = await fetch(`${API_BASE}/admin/camps/${campId}/payments${query}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) throw new ApiError(res.status, `Export failed (${res.status})`);
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const match = /filename="?([^"]+)"?/i.exec(disp);
      const filename = match?.[1] || "nivar-bank-reconciliation.csv";
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 5_000);
      toast.success("Downloaded Bank Reconciliation CSV");
    } catch (err) {
      toast.error("CSV export failed", { description: errorMessage(err) });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-[14px] border border-border bg-card p-4 shadow-soft">
          <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            <span>Total Billed</span>
            <IndianRupee className="size-3.5 text-[#014C5E]" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-semibold text-[#013A48] tabular-nums">
            ₹{(summary?.totalBilled ?? 0).toLocaleString("en-IN")}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            Collected: ₹{(summary?.totalCollected ?? 0).toLocaleString("en-IN")} · {summary?.waivedCount ?? 0} waived
          </div>
        </div>

        <button
          type="button"
          onClick={() => setStatusFilter("verified")}
          className={cn(
            "rounded-[14px] border p-4 text-left shadow-soft transition-colors",
            statusFilter === "verified"
              ? "border-emerald-500 bg-emerald-50/80"
              : "border-emerald-200 bg-card hover:bg-emerald-50/40",
          )}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-emerald-800 uppercase">
            <span>Confirmed in Nivar Bank ✓</span>
            <ShieldCheck className="size-4 text-[#1E9563]" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-semibold text-emerald-800 tabular-nums">
            ₹{(summary?.bankVerifiedAmount ?? 0).toLocaleString("en-IN")}
          </div>
          <div className="mt-1 text-[11px] font-medium text-emerald-700">
            {summary?.bankVerifiedCount ?? 0} payment(s) matched in bank
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("unverified")}
          className={cn(
            "rounded-[14px] border p-4 text-left shadow-soft transition-colors",
            statusFilter === "unverified"
              ? "border-amber-500 bg-amber-50"
              : "border-amber-200 bg-card hover:bg-amber-50/40",
          )}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-amber-900 uppercase">
            <span>Paid · Verify in Bank</span>
            <Clock className="size-4 text-amber-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-semibold text-amber-900 tabular-nums">
            ₹{(summary?.paidAwaitingBankAmount ?? 0).toLocaleString("en-IN")}
          </div>
          <div className="mt-1 text-[11px] font-medium text-amber-800">
            {summary?.paidAwaitingBankCount ?? 0} awaiting bank statement check
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("unpaid")}
          className={cn(
            "rounded-[14px] border p-4 text-left shadow-soft transition-colors",
            statusFilter === "unpaid"
              ? "border-rose-400 bg-rose-50"
              : "border-border bg-card hover:bg-muted/40",
          )}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            <span>Unpaid at Desk</span>
            <Wallet className="size-4 text-rose-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-semibold text-rose-700 tabular-nums">
            ₹{(summary?.unpaidAmount ?? 0).toLocaleString("en-IN")}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            {summary?.unpaidCount ?? 0} resident(s) with balance due
          </div>
        </button>
      </div>

      {/* Breakdown by Payment Format */}
      {summary && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {ALL_METHODS.map((m) => {
            const bucket = summary.byMethod[m];
            const active = methodFilter === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setMethodFilter(active ? "all" : m)}
                className={cn(
                  "rounded-xl border px-3 py-2.5 text-left text-xs transition-colors",
                  active
                    ? "border-[#014C5E] bg-[#E4EFF2] text-[#013A48]"
                    : "border-border bg-card hover:bg-muted/35",
                )}
              >
                <div className="font-semibold text-foreground">{CAMP_PAYMENT_METHOD_LABELS[m]}</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#013A48] tabular-nums">
                  ₹{bucket.amount.toLocaleString("en-IN")}
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground tabular-nums">
                  {bucket.count} txn · ₹{bucket.verifiedAmount.toLocaleString("en-IN")} verified
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Filter Toolbar */}
      <Panel bodyClassName="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all", label: "All Billable" },
                { key: "unverified", label: "Paid · Verify in Bank" },
                { key: "verified", label: "Bank Verified ✓" },
                { key: "unpaid", label: "Unpaid / Balance Due" },
                { key: "waived", label: "Waived" },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setStatusFilter(f.key)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  statusFilter === f.key
                    ? "border-[#014C5E] bg-[#014C5E] text-white"
                    : "border-border bg-background text-muted-foreground hover:bg-muted",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-64">
              <SearchInput
                value={searchText}
                onChange={setSearchText}
                placeholder="Booking ID, resident, flat, UTR, payer..."
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exporting}
              className="h-9 gap-1.5 text-xs"
              onClick={() => void handleExportCsv()}
            >
              {exporting ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              Export Bank Reconciliation CSV
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-9 px-2.5"
              onClick={() => void load(false)}
              title="Refresh payments"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </Button>
          </div>
        </div>
      </Panel>

      {error && <ErrorState message={error} onRetry={() => void load(false)} />}

      {/* Reconciliation Table */}
      <Panel
        title="Camp Payments & Bank Statement Reconciliation"
        description="Track every UPI, Bank Transfer (IMPS/NEFT), Cash, and Card collection entering Nivar's bank account with 1-click bank verification and UTR/Payer audit trail."
        icon={<Building2 />}
      >
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Building2 />}
            title="No matching payment records"
            body="Try switching the status/method filter or clearing search to see all camp collections."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase">
                <tr>
                  <th className="px-3.5 py-2.5">Resident &amp; Pass</th>
                  <th className="px-3.5 py-2.5">Packages / Tests</th>
                  <th className="px-3.5 py-2.5">Payable / Paid</th>
                  <th className="px-3.5 py-2.5">Method, UTR &amp; Payer</th>
                  <th className="px-3.5 py-2.5">Bank Status</th>
                  <th className="px-3.5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((reg) => {
                  const isBusy = busyId === reg.id;
                  const billableItems = reg.items.filter((i) => i.itemType !== "free_vital");
                  return (
                    <tr key={reg.id} className="hover:bg-muted/25">
                      <td className="px-3.5 py-3 align-top">
                        <div className="font-mono font-bold text-[#013A48]">{reg.bookingCode}</div>
                        <div className="font-medium text-foreground">{reg.patientName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {[reg.towerBlock, reg.flatNumber].filter(Boolean).join(" · ") || "Flat N/A"} · +91 {reg.phone}
                        </div>
                      </td>

                      <td className="px-3.5 py-3 align-top">
                        <div className="flex max-w-xs flex-wrap gap-1">
                          {billableItems.length === 0 ? (
                            <span className="text-muted-foreground">Free Vitals Only</span>
                          ) : (
                            billableItems.map((item) => (
                              <span
                                key={item.id}
                                className="rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                              >
                                {item.name}
                              </span>
                            ))
                          )}
                        </div>
                        {reg.priceOverrideReason && (
                          <div className="mt-1 text-[10px] text-amber-800">
                            Override: {reg.priceOverrideReason}
                          </div>
                        )}
                      </td>

                      <td className="px-3.5 py-3 align-top font-mono tabular-nums">
                        <div className="font-semibold text-foreground">
                          {reg.priceOverrideAmount !== null && reg.originalTotalAmount !== reg.totalAmount && (
                            <span className="mr-1 text-muted-foreground line-through">₹{reg.originalTotalAmount}</span>
                          )}
                          ₹{reg.totalAmount}
                        </div>
                        <div className="mt-0.5 text-[11px]">
                          <span className="text-emerald-700">Paid ₹{reg.paidAmount}</span>
                          {reg.balanceDue > 0 && (
                            <span className="ml-1.5 font-semibold text-rose-700">Due ₹{reg.balanceDue}</span>
                          )}
                        </div>
                      </td>

                      <td className="px-3.5 py-3 align-top">
                        {reg.paymentMethod ? (
                          <span className="inline-block rounded bg-[#E4EFF2] px-2 py-0.5 text-[10px] font-semibold text-[#014C5E]">
                            {CAMP_PAYMENT_METHOD_LABELS[reg.paymentMethod]}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Not recorded</span>
                        )}
                        {reg.bankReferenceUtr && (
                          <div className="mt-1 font-mono text-[11px] text-foreground">
                            UTR: {reg.bankReferenceUtr}
                          </div>
                        )}
                        {reg.paymentPayerName && (
                          <div className="text-[11px] text-muted-foreground">Payer: {reg.paymentPayerName}</div>
                        )}
                        {reg.paymentNotes && (
                          <div className="text-[10px] italic text-muted-foreground">{reg.paymentNotes}</div>
                        )}
                      </td>

                      <td className="px-3.5 py-3 align-top">
                        {reg.paymentStatus === "waived" ? (
                          <span className="inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                            Waived
                          </span>
                        ) : reg.bankReceivedVerified ? (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              <CheckCircle2 className="size-3" />
                              Bank Verified ✓
                            </span>
                            {reg.bankVerifiedAt && (
                              <div className="mt-0.5 text-[10px] text-muted-foreground">
                                {new Date(reg.bankVerifiedAt).toLocaleTimeString("en-IN", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </div>
                            )}
                          </div>
                        ) : reg.paidAmount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            <Clock className="size-3" />
                            Paid · Verify Bank
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-semibold text-rose-700">
                            Unpaid (₹{reg.balanceDue})
                          </span>
                        )}
                      </td>

                      <td className="px-3.5 py-3 text-right align-top">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {reg.paymentStatus !== "waived" && (
                            <Button
                              type="button"
                              size="sm"
                              variant={reg.bankReceivedVerified ? "ghost" : "default"}
                              disabled={isBusy}
                              className={cn(
                                "h-7 px-2.5 text-[11px]",
                                !reg.bankReceivedVerified && "bg-[#1E9563] text-white hover:bg-[#167a50]",
                              )}
                              onClick={() => void handleToggleBankVerified(reg)}
                            >
                              {isBusy ? (
                                <Loader2 className="mr-1 size-3 animate-spin" />
                              ) : reg.bankReceivedVerified ? (
                                <Undo2 className="mr-1 size-3" />
                              ) : (
                                <CheckCircle2 className="mr-1 size-3" />
                              )}
                              {reg.bankReceivedVerified ? "Unverify" : "Confirm in Bank ✓"}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px]"
                            onClick={() => setRecordTarget(reg)}
                          >
                            {reg.paidAmount > 0 ? "Edit / UTR" : "Record Payment"}
                          </Button>
                          {isCampReceiptAvailable(reg) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={receiptBusyId === reg.id}
                              className="h-7 px-2 text-[11px]"
                              title={`Download payment receipt for ${reg.bookingCode}`}
                              onClick={() => void handleDownloadReceipt(reg)}
                            >
                              {receiptBusyId === reg.id ? (
                                <Loader2 className="mr-1 size-3 animate-spin" />
                              ) : (
                                <ReceiptText className="mr-1 size-3" />
                              )}
                              Receipt
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {recordTarget && (
        <RecordPaymentDialog
          key={`${recordTarget.id}:${recordTarget.version}`}
          campId={campId}
          registration={recordTarget}
          onClose={() => setRecordTarget(null)}
          onSaved={async () => {
            setRecordTarget(null);
            await load(true);
            onStatsMutated?.();
          }}
        />
      )}
    </div>
  );
}

function RecordPaymentDialog({
  campId,
  registration,
  onClose,
  onSaved,
}: {
  campId: string;
  registration: AdminCampRegistrationDto;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [method, setMethod] = useState<CampPaymentMethod>(() => registration.paymentMethod ?? "upi");
  const [amount, setAmount] = useState(() =>
    String(registration.paidAmount > 0 ? registration.paidAmount : registration.totalAmount),
  );
  const [utr, setUtr] = useState(() => registration.bankReferenceUtr ?? "");
  const [payerName, setPayerName] = useState(() => registration.paymentPayerName ?? registration.patientName);
  const [notes, setNotes] = useState(() => registration.paymentNotes ?? "");
  const [verified, setVerified] = useState(() => registration.bankReceivedVerified);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.patch<PaymentPatchResponse>(`/admin/camps/${campId}/payments`, {
        registrationId: registration.id,
        action: "record_payment",
        paymentMethod: method,
        paidAmount: Math.max(0, Number(amount) || 0),
        bankReferenceUtr: utr,
        paymentPayerName: payerName,
        paymentNotes: notes,
        markBankVerified: verified,
      });
      toast.success(`Payment updated for ${registration.bookingCode}`, {
        description: receiptToastDescription(res?.receipt),
      });
      await onSaved();
    } catch (err) {
      toast.error("Could not save payment", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Building2 className="size-4 text-[#014C5E]" />
            Record Payment · {registration.bookingCode}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {registration.patientName} · Final Payable: <strong>₹{registration.totalAmount}</strong> (Currently paid: ₹
            {registration.paidAmount})
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Payment Format</Label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as CampPaymentMethod)}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                {ALL_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {CAMP_PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label className="text-xs">Amount Collected (₹)</Label>
              <Input
                type="number"
                min={0}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="mt-1 h-9 font-mono text-xs"
                required
              />
            </div>
          </div>

          <div>
            <Label className="text-xs">UTR / UPI / Bank Reference No.</Label>
            <Input
              value={utr}
              onChange={(e) => setUtr(e.target.value)}
              placeholder="e.g. 434012987654 or IMPS Ref"
              className="mt-1 h-9 font-mono text-xs"
            />
          </div>

          <div>
            <Label className="text-xs">Payer Name (as shown on Bank / UPI alert)</Label>
            <Input
              value={payerName}
              onChange={(e) => setPayerName(e.target.value)}
              placeholder="e.g. Rajeshwar Nair (or spouse/family payer name)"
              className="mt-1 h-9 text-xs"
            />
          </div>

          <div>
            <Label className="text-xs">Reconciliation Notes (optional)</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Paid via spouse UPI; matched in HDFC statement"
              className="mt-1 h-9 text-xs"
            />
          </div>

          <label className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-950">
            <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
            Confirmed received in Nivar Bank Account ✓
          </label>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="bg-[#014C5E] text-white hover:bg-[#013A48]">
              {saving && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Save Payment &amp; Reconciliation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
