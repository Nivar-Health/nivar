"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  PhoneIncoming,
  RotateCw,
  Save,
  Sparkles,
  StickyNote,
  UserCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { FilePreviewDialog } from "@/components/ops/authenticated-file";
import { LeadStatusBadge, LeadTypeBadge } from "@/components/ops/ops-badges";
import { SlaCountdown, useTicker } from "@/components/ops/sla-timer";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatPhone, relative } from "@/lib/format";
import { phoneDigits } from "@/lib/phone";
import { SITE } from "@/lib/site-facts";
import type { Lead, LeadStatus, LeadType } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, SearchInput, TableSkeleton } from "./admin-ui";
import { ConvertLeadDrawer } from "./convert-lead-drawer";
import { useAdminLeadsPage } from "./use-admin-data";

const PAGE_SIZE = 25;

const STATUS_OPTIONS: { value: "all" | LeadStatus; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "follow_up", label: "Follow-up" },
  { value: "converted", label: "Converted" },
  { value: "outside_area", label: "Outside area" },
  { value: "closed", label: "Closed" },
];

const TYPE_OPTIONS: { value: "all" | LeadType; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "callback", label: "Callback" },
  { value: "rx_quote", label: "Rx Quote" },
  { value: "waitlist", label: "Waitlist" },
  { value: "nri", label: "NRI / Family" },
];

function ContactButtons({ lead, compact = false }: { lead: Lead; compact?: boolean }) {
  const digits = phoneDigits(lead.phone);
  const [copied, setCopied] = useState(false);

  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(digits.length === 10 ? `+91 ${digits}` : lead.phone);
      setCopied(true);
      toast.success("Phone number copied");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Couldn't copy phone number");
    }
  };

  if (digits.length !== 10) {
    return (
      <Button type="button" size="sm" variant="outline" className="h-8 px-2.5 text-xs" onClick={copyPhone}>
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        Copy contact
      </Button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <a
        href={`tel:+91${digits}`}
        aria-label={`Call ${lead.name} on ${formatPhone(digits)}`}
        className={cn(buttonVariants({ size: "sm" }), compact ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-xs")}
      >
        <Phone className="size-3.5" />
        Call
      </a>
      {SITE.whatsapp ? (
        <a
          href={`https://wa.me/91${digits}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`WhatsApp ${lead.name}`}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), compact ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-xs")}
        >
          <MessageCircle className="size-3.5" />
          WhatsApp
        </a>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={copyPhone}
          className={compact ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-xs"}
        >
          {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy #"}
        </Button>
      )}
    </div>
  );
}

function NotesEditor({
  lead,
  onSave,
  saving,
}: {
  lead: Lead;
  onSave: (notes: string) => Promise<void>;
  saving: boolean;
}) {
  const [open, setOpen] = useState(Boolean(lead.internalNotes));
  const [draft, setDraft] = useState(lead.internalNotes ?? "");
  const dirty = draft.trim() !== (lead.internalNotes ?? "").trim();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <StickyNote className="size-3" />
        Add internal note
      </button>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <Textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Internal coordinator note (not shown to patient)..."
        className="min-h-16 bg-background text-xs"
      />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          disabled={!dirty || saving}
          onClick={() => void onSave(draft.trim())}
        >
          {saving ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
          Save note
        </Button>
        {!lead.internalNotes && (
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setOpen(false)}>
            Hide
          </Button>
        )}
      </div>
    </div>
  );
}

export function CallbacksPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { user } = useAuth();
  const nowMs = useTicker(1_000);

  const statusFilter = (params.get("status") as "all" | LeadStatus) || "all";
  const typeFilter = (params.get("leadType") as "all" | LeadType) || "all";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [queryInput, setQueryInput] = useState(params.get("q") ?? "");
  const [debouncedQuery, setDebouncedQuery] = useState(params.get("q") ?? "");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rxFile, setRxFile] = useState<{ fileId: string; name: string } | null>(null);
  const [convertLead, setConvertLead] = useState<Lead | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(queryInput.trim()), 280);
    return () => clearTimeout(t);
  }, [queryInput]);

  const queryString = qs({
    status: statusFilter === "all" ? undefined : statusFilter,
    leadType: typeFilter === "all" ? undefined : typeFilter,
    search: debouncedQuery || undefined,
    page,
    limit: PAGE_SIZE,
  });

  const knownIds = useRef<Set<string> | null>(null);
  const { data, error, loading, fetchedAt, reload } = useAdminLeadsPage(queryString, (incoming) => {
    if (knownIds.current && !knownIds.current.has(incoming.id) && incoming.status === "new") {
      toast(`New ${incoming.leadType === "rx_quote" ? "Rx quote" : "callback"} from ${incoming.name}`, {
        description: incoming.area || incoming.city || undefined,
      });
    }
  });

  useEffect(() => {
    if (!data) return;
    knownIds.current = new Set(data.leads.map((l) => l.id));
  }, [data]);

  const setParams = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all") sp.delete(k);
      else sp.set(k, v);
    }
    if (!("page" in patch)) sp.delete("page");
    const s = sp.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const patchLead = async (id: string, body: Record<string, unknown>, successMsg: string) => {
    setBusyId(id);
    try {
      await api.patch<{ lead: Lead }>(`/admin/leads/${id}`, body);
      toast.success(successMsg);
      reload();
    } catch (err) {
      toast.error("Couldn't update request", { description: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const leads = data?.leads ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = statusFilter !== "all" || typeFilter !== "all" || Boolean(debouncedQuery);

  return (
    <>
      <PageHeader
        title="Callbacks, Rx Quotes & Waitlist"
        description={`Realtime CRM desk · 30-minute SLA (${SITE.hours.inSentence}) · 1-click convert to booking.`}
        actions={
          <>
            {fetchedAt && (
              <span className="text-xs text-muted-foreground" role="status">
                Synced {relative(fetchedAt)}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={reload} className="h-9">
              <RotateCw /> Refresh
            </Button>
          </>
        }
      />

      {/* Filter bar */}
      <div className="mb-4 flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <SearchInput
          value={queryInput}
          onChange={(v) => {
            setQueryInput(v);
            if (page !== 1) setParams({ page: null });
          }}
          placeholder="Search caller, phone, area, or note"
          className="lg:w-80"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select value={statusFilter} onValueChange={(v) => setParams({ status: (v as string) ?? "all" })}>
            <SelectTrigger className="h-9 min-w-40 bg-card" aria-label="Filter by status">
              <SelectValue>
                {(v: string) => STATUS_OPTIONS.find((o) => o.value === v)?.label ?? "All statuses"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={typeFilter} onValueChange={(v) => setParams({ leadType: (v as string) ?? "all" })}>
            <SelectTrigger className="h-9 min-w-36 bg-card" aria-label="Filter by type">
              <SelectValue>
                {(v: string) => TYPE_OPTIONS.find((o) => o.value === v)?.label ?? "All types"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {TYPE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 text-muted-foreground"
              onClick={() => {
                setQueryInput("");
                setDebouncedQuery("");
                router.replace(pathname, { scroll: false });
              }}
            >
              <X /> Clear
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reload} />
        </div>
      )}

      <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-soft">
        {loading && !data ? (
          <TableSkeleton rows={8} cols={5} />
        ) : leads.length === 0 ? (
          <EmptyState
            icon={<PhoneIncoming />}
            title={hasFilters ? "No requests match these filters" : "No callback or Rx requests yet"}
            body={hasFilters ? "Try broadening status, type, or search." : "Incoming callback, Rx quote, and waitlist leads stream in live here."}
            className="py-14"
          />
        ) : (
          <>
            {/* Mobile / tablet card view */}
            <ul className="divide-y divide-border/70 lg:hidden">
              {leads.map((lead) => {
                const status: LeadStatus = lead.status ?? "new";
                const slaDue = lead.slaDueAt || new Date(Date.parse(lead.createdAt) + 30 * 60_000).toISOString();
                const isClaimedByMe = Boolean(user && lead.assignedTo === user.id);
                return (
                  <li key={lead.id} className="flex flex-col gap-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[15px] font-semibold">{lead.name}</span>
                          <LeadTypeBadge type={lead.leadType} />
                          <LeadStatusBadge status={status} />
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          {formatPhone(lead.phone)} · {relative(lead.createdAt)}
                        </div>
                      </div>
                      {status === "new" && (
                        <SlaCountdown dueAt={slaDue} warnRemainingMin={12} label="30m" nowMs={nowMs} compact />
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {lead.serviceCategory && (
                        <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{lead.serviceCategory}</span>
                      )}
                      {lead.whoFor && (
                        <span className="rounded-full bg-muted px-2 py-0.5">For: {lead.whoFor}</span>
                      )}
                      {lead.preferredLanguage && (
                        <span className="rounded-full bg-muted px-2 py-0.5">{lead.preferredLanguage}</span>
                      )}
                      {(lead.area || lead.pincode || lead.city) && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5">
                          <MapPin className="size-3 text-muted-foreground" />
                          {[lead.area, lead.pincode, lead.city].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </div>

                    {lead.message && (
                      <p className="text-xs leading-relaxed whitespace-pre-line text-foreground/90">{lead.message}</p>
                    )}

                    {lead.prescriptionFileId && (
                      <div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 border-primary/40 bg-aqua/50 text-xs text-primary"
                          onClick={() => setRxFile({ fileId: lead.prescriptionFileId!, name: lead.name })}
                        >
                          <FileText className="size-3.5" />
                          View attached prescription
                        </Button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <ContactButtons lead={lead} compact />
                      <Select
                        value={status}
                        disabled={busyId === lead.id}
                        onValueChange={(v) =>
                          v && void patchLead(lead.id, { status: v }, `Marked ${lead.name} as ${v.replace("_", " ")}`)
                        }
                      >
                        <SelectTrigger className="h-8 w-36 bg-background text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {STATUS_OPTIONS.filter((o) => o.value !== "all").map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {!lead.assignedTo && user && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          disabled={busyId === lead.id}
                          onClick={() => void patchLead(lead.id, { assignedTo: user.id }, `Claimed ${lead.name}`)}
                        >
                          <UserCheck className="size-3.5" /> Claim
                        </Button>
                      )}
                      {isClaimedByMe && (
                        <span className="rounded-full bg-aqua px-2 py-0.5 text-[11px] font-medium text-primary">
                          Claimed by you
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                      {lead.convertedBookingId ? (
                        <Link
                          href={`/admin/bookings/${lead.convertedBookingId}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-success hover:underline"
                        >
                          <ExternalLink className="size-3.5" />
                          View converted booking
                        </Link>
                      ) : (
                        <Button size="sm" className="h-8 text-xs" onClick={() => setConvertLead(lead)}>
                          <Sparkles className="size-3.5" />
                          Convert to Booking
                        </Button>
                      )}
                    </div>

                    <NotesEditor
                      lead={lead}
                      saving={busyId === lead.id}
                      onSave={(internalNotes) => patchLead(lead.id, { internalNotes }, "Saved internal note")}
                    />
                  </li>
                );
              })}
            </ul>

            {/* Desktop high-density CRM table */}
            <Table className="hidden min-w-[980px] lg:table">
              <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5 text-xs font-medium text-muted-foreground">Caller & SLA</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Type & Request Details</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Disposition & Notes</TableHead>
                  <TableHead className="pr-5 text-right text-xs font-medium text-muted-foreground">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leads.map((lead) => {
                  const status: LeadStatus = lead.status ?? "new";
                  const slaDue = lead.slaDueAt || new Date(Date.parse(lead.createdAt) + 30 * 60_000).toISOString();
                  const isClaimedByMe = Boolean(user && lead.assignedTo === user.id);

                  return (
                    <TableRow key={lead.id} className="border-border/70 align-top hover:bg-muted/25">
                      <TableCell className="w-60 py-3.5 pl-5 whitespace-normal">
                        <div className="font-semibold text-foreground">{lead.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">{formatPhone(lead.phone)}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {status === "new" ? (
                            <SlaCountdown dueAt={slaDue} warnRemainingMin={12} label="30m" nowMs={nowMs} compact />
                          ) : (
                            <LeadStatusBadge status={status} />
                          )}
                        </div>
                        <div className="mt-1.5 text-[11px] text-muted-foreground" title={formatDateTime(lead.createdAt)}>
                          Received {relative(lead.createdAt)}
                        </div>
                      </TableCell>

                      <TableCell className="max-w-md py-3.5 whitespace-normal">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <LeadTypeBadge type={lead.leadType} />
                          {lead.serviceCategory && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
                              {lead.serviceCategory}
                            </span>
                          )}
                          {lead.whoFor && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">For: {lead.whoFor}</span>
                          )}
                          {lead.preferredLanguage && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">{lead.preferredLanguage}</span>
                          )}
                        </div>

                        {(lead.area || lead.pincode || lead.city) && (
                          <div className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
                            <MapPin className="size-3 shrink-0" />
                            <span>{[lead.area, lead.pincode, lead.city].filter(Boolean).join(" · ")}</span>
                          </div>
                        )}

                        {lead.message && (
                          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed whitespace-pre-line text-foreground/90">
                            {lead.message}
                          </p>
                        )}

                        {lead.prescriptionFileId && (
                          <div className="mt-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1.5 border-primary/40 bg-aqua/50 px-2.5 text-xs text-primary hover:bg-aqua"
                              onClick={() => setRxFile({ fileId: lead.prescriptionFileId!, name: lead.name })}
                            >
                              <FileText className="size-3.5" />
                              Preview Prescription
                            </Button>
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="w-72 py-3.5 whitespace-normal">
                        <div className="flex flex-wrap items-center gap-2">
                          <Select
                            value={status}
                            disabled={busyId === lead.id}
                            onValueChange={(v) =>
                              v && void patchLead(lead.id, { status: v }, `Status updated to ${v.replace("_", " ")}`)
                            }
                          >
                            <SelectTrigger className="h-8 w-36 bg-card text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {STATUS_OPTIONS.filter((o) => o.value !== "all").map((o) => (
                                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          {lead.assignedTo ? (
                            <button
                              type="button"
                              disabled={busyId === lead.id}
                              onClick={() =>
                                isClaimedByMe &&
                                void patchLead(lead.id, { assignedTo: null }, `Released ${lead.name}`)
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                                isClaimedByMe
                                  ? "border-primary/40 bg-aqua text-primary hover:bg-aqua-2"
                                  : "border-border bg-muted text-muted-foreground",
                              )}
                              title={isClaimedByMe ? "Click to unclaim" : "Assigned to coordinator"}
                            >
                              <UserCheck className="size-3" />
                              {isClaimedByMe ? "Claimed (you)" : "Assigned"}
                            </button>
                          ) : (
                            user && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                disabled={busyId === lead.id}
                                onClick={() => void patchLead(lead.id, { assignedTo: user.id }, `Claimed ${lead.name}`)}
                              >
                                <UserCheck className="size-3.5" />
                                Claim
                              </Button>
                            )
                          )}
                        </div>

                        <NotesEditor
                          lead={lead}
                          saving={busyId === lead.id}
                          onSave={(internalNotes) => patchLead(lead.id, { internalNotes }, "Saved internal note")}
                        />
                      </TableCell>

                      <TableCell className="w-56 py-3.5 pr-5 text-right whitespace-normal">
                        <div className="flex flex-col items-end gap-2">
                          <ContactButtons lead={lead} compact />
                          {lead.convertedBookingId ? (
                            <Link
                              href={`/admin/bookings/${lead.convertedBookingId}`}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-success/40 bg-success-bg px-2.5 text-xs font-semibold text-success hover:bg-success/15"
                            >
                              <ExternalLink className="size-3.5" />
                              Open Booking
                            </Link>
                          ) : (
                            <Button
                              size="sm"
                              className="h-8 px-3 text-xs"
                              onClick={() => setConvertLead(lead)}
                            >
                              <Sparkles className="size-3.5" />
                              Convert to Booking
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-border/70 px-5 py-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} requests
              </span>
              {pages > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Previous page"
                    disabled={page <= 1}
                    onClick={() => setParams({ page: String(page - 1) })}
                  >
                    <ChevronLeft />
                  </Button>
                  <span className="px-1.5 font-medium text-foreground tabular-nums">
                    {page} / {pages}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Next page"
                    disabled={page >= pages}
                    onClick={() => setParams({ page: String(page + 1) })}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <FilePreviewDialog
        fileId={rxFile?.fileId ?? null}
        open={Boolean(rxFile)}
        onOpenChange={(o) => {
          if (!o) setRxFile(null);
        }}
        title={rxFile ? `Prescription · ${rxFile.name}` : "Prescription"}
      />

      <ConvertLeadDrawer
        lead={convertLead}
        open={Boolean(convertLead)}
        onOpenChange={(o) => {
          if (!o) setConvertLead(null);
        }}
        onConverted={() => reload()}
      />
    </>
  );
}
