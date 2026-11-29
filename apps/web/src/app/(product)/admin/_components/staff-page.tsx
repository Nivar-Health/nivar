"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Award,
  Briefcase,
  CheckCircle2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Shield,
  Stethoscope,
  UserRound,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";
import { DUTY_STATUS_META, DutyStatusBadge } from "@/components/ops/ops-badges";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UserAvatar } from "@/components/user-menu";
import { api, errorMessage } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import type { DutyStatus, ServiceZone, StaffMember, StaffRole } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, SearchInput } from "./admin-ui";
import { AddStaffDialog } from "./add-staff-dialog";
import { EditStaffDialog } from "./edit-staff-dialog";
import { useAdminResource, useStaff } from "./use-admin-data";

const DUTY_LIST: DutyStatus[] = ["available", "on_visit", "in_consult", "on_break", "off_duty"];

function LoadMeter({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          n === 0 ? "bg-success" : n < 3 ? "bg-saffron" : "bg-danger",
        )}
      />
      <span className="text-[13px] font-medium tabular-nums">{n === 0 ? "Free" : `${n} active`}</span>
    </span>
  );
}

function StaffCard({
  member,
  zoneNames,
  onDutyChange,
  onAccessToggle,
  onEdit,
  busy,
}: {
  member: StaffMember;
  zoneNames: string[];
  onDutyChange: (m: StaffMember, duty: DutyStatus) => void;
  onAccessToggle: (m: StaffMember, active: boolean) => void;
  onEdit: (m: StaffMember) => void;
  busy: boolean;
}) {
  const active = member.isActive !== false;
  const isNurse = member.role === "nurse";
  const isDoctor = member.role === "doctor";
  const isAdmin = member.role === "admin";
  const hub = member.baseLocation?.label?.replace(/^Nivar Hub,\s*/i, "");
  const duty: DutyStatus = member.dutyStatus ?? "available";

  return (
    <article
      className={cn(
        "flex flex-col rounded-[14px] border border-border bg-card shadow-soft transition-opacity",
        !active && "border-danger/30 bg-card/70",
      )}
    >
      <div className="flex items-start gap-3 p-4 pb-3">
        <UserAvatar name={member.name} src={member.avatarUrl} size="lg" className={cn(!active && "opacity-50 grayscale")} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className={cn("truncate text-[15px] font-semibold", !active && "text-muted-foreground")}>{member.name}</h3>
            {!active && (
              <span className="shrink-0 rounded border border-danger/40 bg-danger-bg px-1.5 py-px text-[10.5px] font-semibold text-danger">
                Login Revoked
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {member.qualifications ?? (isNurse ? "Registered Nurse" : isDoctor ? "Doctor" : "Admin Ops")}
          </p>
          {isDoctor && member.councilName && (
            <p className="truncate text-[11px] text-muted-foreground">{member.councilName}</p>
          )}
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Edit ${member.name}`}
          onClick={() => onEdit(member)}
        >
          <Pencil className="size-3.5" />
        </Button>
      </div>

      {!isAdmin && (
        <dl className="grid grid-cols-[0.85fr_1.25fr_0.9fr] gap-px border-y border-border/70 bg-border/70">
          <div className="bg-card px-3.5 py-2.5">
            <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Briefcase className="size-3" />
              Exp
            </dt>
            <dd className="mt-0.5 text-[13px] font-medium">{member.yearsExperience ? `${member.yearsExperience} yrs` : "New"}</dd>
          </div>
          <div className="min-w-0 bg-card px-3.5 py-2.5">
            <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
              {isNurse ? <MapPin className="size-3" /> : <Award className="size-3" />}
              {isNurse ? "Hub" : "Speciality"}
            </dt>
            <dd className="mt-0.5 truncate text-[13px] font-medium" title={isNurse ? hub : member.specialization}>
              {(isNurse ? hub : member.specialization) ?? "Not set"}
            </dd>
          </div>
          <div className="bg-card px-3.5 py-2.5">
            <dt className="text-[11px] text-muted-foreground">Load</dt>
            <dd className="mt-0.5">
              <LoadMeter n={member.activeBookings} />
            </dd>
          </div>
        </dl>
      )}

      {/* Duty Status (separated cleanly from Account Login Access — Bug #4 Fix!) */}
      <div className="flex flex-col gap-2.5 border-b border-border/70 px-4 py-3">
        {!isAdmin && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Shift duty status</span>
            <Select
              value={duty}
              disabled={busy || !active}
              onValueChange={(v) => v && onDutyChange(member, v as DutyStatus)}
            >
              <SelectTrigger className="h-7 w-36 bg-background text-xs">
                <SelectValue>
                  {(v: DutyStatus) => <DutyStatusBadge status={v} compact className="border-0 bg-transparent px-0" />}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DUTY_LIST.map((d) => (
                  <SelectItem key={d} value={d}>
                    <span className="flex items-center gap-2 text-xs">
                      <span className={cn("size-2 rounded-full", DUTY_STATUS_META[d].dotClass)} />
                      {DUTY_STATUS_META[d].label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <Tooltip>
            <TooltipTrigger render={<span className="cursor-help text-xs font-medium text-muted-foreground underline decoration-dotted underline-offset-2" />}>
              Account login access
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-56">
              Turning this off immediately revokes app login. Use &quot;Off Duty&quot; above to pause shift dispatch without locking their account.
            </TooltipContent>
          </Tooltip>
          <Switch
            checked={active}
            disabled={busy}
            aria-label={`${active ? "Revoke login for" : "Restore login for"} ${member.name}`}
            onCheckedChange={(v) => onAccessToggle(member, v)}
          />
        </div>

        {zoneNames.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {zoneNames.map((zn) => (
              <span key={zn} className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/80">
                {zn}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-xs text-muted-foreground">
        {member.email && (
          <a href={`mailto:${member.email}`} className="inline-flex min-w-0 items-center gap-1.5 hover:text-foreground">
            <Mail className="size-3.5 shrink-0" />
            <span className="truncate">{member.email}</span>
          </a>
        )}
        {member.phone && (
          <a href={`tel:${member.phone}`} className="inline-flex items-center gap-1.5 hover:text-foreground">
            <Phone className="size-3.5" />
            {formatPhone(member.phone)}
          </a>
        )}
        {isDoctor && member.registrationNo && (
          <span className="ml-auto font-mono text-[11px] font-medium text-foreground">{member.registrationNo}</span>
        )}
      </div>
    </article>
  );
}

function parseStaffRoleParam(v: string | null): StaffRole {
  if (v === "doctor" || v === "admin" || v === "nurse") return v;
  return "nurse";
}

export function StaffPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const clinical = useStaff(null);
  const admins = useStaff("admin");
  const zonesRes = useAdminResource<{ zones: ServiceZone[] }>("/admin/zones");

  const tab = parseStaffRoleParam(searchParams.get("role"));
  const dutyOnly = searchParams.get("duty") === "on_duty" && tab !== "admin";

  const updateUrl = (patch: { role?: StaffRole; duty?: "on_duty" | null }) => {
    const sp = new URLSearchParams(searchParams.toString());
    const nextRole = patch.role ?? tab;
    if (nextRole === "nurse") sp.delete("role");
    else sp.set("role", nextRole);
    if (nextRole === "admin") {
      sp.delete("duty");
    } else if ("duty" in patch) {
      if (patch.duty === "on_duty") sp.set("duty", "on_duty");
      else sp.delete("duty");
    }
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const setTab = (nextRole: StaffRole) => updateUrl({ role: nextRole });
  const [query, setQuery] = useState("");
  const [overrides, setOverrides] = useState<Record<string, StaffMember>>({});
  const [added, setAdded] = useState<StaffMember[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [addDialog, setAddDialog] = useState({ open: false, n: 0 });
  const [editDialog, setEditDialog] = useState<{ open: boolean; member: StaffMember | null; n: number }>({
    open: false,
    member: null,
    n: 0,
  });
  const [confirmRevoke, setConfirmRevoke] = useState<StaffMember | null>(null);

  const zoneById = useMemo(
    () => new Map((zonesRes.data?.zones ?? []).map((z) => [z.id, z.name.split(" (")[0]])),
    [zonesRes.data],
  );

  const all = useMemo(() => {
    const list = [...(clinical.staff ?? []), ...(admins.staff ?? [])];
    for (const a of added) if (!list.some((s) => s.id === a.id)) list.push(a);
    return list.map((s) =>
      overrides[s.id] && (overrides[s.id].updatedAt ?? "") >= (s.updatedAt ?? "")
        ? { ...s, ...overrides[s.id], activeBookings: s.activeBookings }
        : s,
    );
  }, [clinical.staff, admins.staff, added, overrides]);

  const counts = {
    nurse: all.filter((s) => s.role === "nurse").length,
    doctor: all.filter((s) => s.role === "doctor").length,
    admin: all.filter((s) => s.role === "admin").length,
  };
  const onDutyCount = (r: "nurse" | "doctor") =>
    all.filter((s) => s.role === r && s.isActive !== false && s.dutyStatus !== "off_duty").length;

  const visible = all
    .filter((s) => s.role === tab)
    .filter((s) => (!dutyOnly ? true : s.isActive !== false && s.dutyStatus !== "off_duty"))
    .filter((s) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [s.name, s.email, s.phone, s.specialization, s.qualifications, s.registrationNo, s.baseLocation?.label]
        .join(" ")
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => Number(b.isActive !== false) - Number(a.isActive !== false) || a.name.localeCompare(b.name));

  const reloadAll = () => {
    clinical.reload();
    admins.reload();
  };

  const updateDuty = async (m: StaffMember, dutyStatus: DutyStatus) => {
    setBusy(m.id);
    const optimistic = { ...m, dutyStatus, updatedAt: new Date().toISOString() };
    setOverrides((o) => ({ ...o, [m.id]: optimistic }));
    try {
      const res = await api.patch<{ staff: StaffMember }>(`/admin/staff/${m.id}`, { dutyStatus });
      setOverrides((o) => ({ ...o, [m.id]: res.staff }));
      toast.success(`${m.name} marked ${DUTY_STATUS_META[dutyStatus].label}`, {
        description: "Account login access remains active.",
      });
      reloadAll();
    } catch (err) {
      setOverrides((o) => {
        const copy = { ...o };
        delete copy[m.id];
        return copy;
      });
      toast.error("Couldn't update duty status", { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const applyAccess = async (m: StaffMember, isActive: boolean) => {
    setBusy(m.id);
    const optimistic = { ...m, isActive, updatedAt: new Date().toISOString() };
    setOverrides((o) => ({ ...o, [m.id]: optimistic }));
    try {
      const res = await api.patch<{ staff: StaffMember }>(`/admin/staff/${m.id}`, { isActive });
      setOverrides((o) => ({ ...o, [m.id]: res.staff }));
      toast.success(isActive ? `${m.name} account restored` : `${m.name} account access revoked`, {
        description: isActive
          ? "They can sign in again."
          : m.activeBookings
            ? `Warning: ${m.activeBookings} active visit(s) still assigned.`
            : "They can no longer sign in.",
      });
      reloadAll();
    } catch (err) {
      setOverrides((o) => {
        const copy = { ...o };
        delete copy[m.id];
        return copy;
      });
      toast.error("Couldn't update account access", { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleAccessToggle = (m: StaffMember, nextActive: boolean) => {
    if (!nextActive) {
      setConfirmRevoke(m);
    } else {
      void applyAccess(m, true);
    }
  };

  const error = clinical.error ?? admins.error;
  const loaded = Boolean(clinical.staff || admins.staff);

  return (
    <>
      <PageHeader
        title="Staff & Clinical Roster"
        description={
          loaded
            ? `${onDutyCount("nurse")} of ${counts.nurse} nurses on duty · ${onDutyCount("doctor")} of ${counts.doctor} doctors on duty · ${counts.admin} ops admins`
            : "Manage shifts, duty status, credentials, and account access"
        }
        actions={
          <Button className="h-9 px-3.5" onClick={() => setAddDialog((d) => ({ open: true, n: d.n + 1 }))}>
            <Plus />
            Add staff
          </Button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <Tabs value={tab} onValueChange={(v) => setTab(v as StaffRole)}>
            <TabsList className="h-9 bg-muted/80 p-1 group-data-horizontal/tabs:h-9">
              <TabsTrigger value="nurse" className="px-3">
                <UserRound />
                Nurses
                <span className="ml-0.5 rounded-full bg-foreground/8 px-1.5 text-[11px] text-foreground-2 tabular-nums">
                  {counts.nurse}
                </span>
              </TabsTrigger>
              <TabsTrigger value="doctor" className="px-3">
                <Stethoscope />
                Doctors
                <span className="ml-0.5 rounded-full bg-foreground/8 px-1.5 text-[11px] text-foreground-2 tabular-nums">
                  {counts.doctor}
                </span>
              </TabsTrigger>
              <TabsTrigger value="admin" className="px-3">
                <Shield />
                Admins
                <span className="ml-0.5 rounded-full bg-foreground/8 px-1.5 text-[11px] text-foreground-2 tabular-nums">
                  {counts.admin}
                </span>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {tab !== "admin" && (
            <button
              type="button"
              aria-pressed={dutyOnly}
              onClick={() => updateUrl({ duty: dutyOnly ? null : "on_duty" })}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
                dutyOnly
                  ? "border-success bg-success-bg text-success"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
              <span>On duty only</span>
              <span className="rounded-full bg-foreground/8 px-1.5 py-px text-[11px] font-bold">
                {onDutyCount(tab)}
              </span>
            </button>
          )}
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder={`Search ${tab}s`} className="sm:w-72" />
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reloadAll} />
        </div>
      )}

      {!loaded ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-56 rounded-[14px]" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-[14px] border border-border bg-card">
          <EmptyState
            icon={<UsersRound />}
            title={
              query
                ? "No one matches that search"
                : dutyOnly
                  ? `No ${tab}s currently on duty`
                  : `No ${tab}s yet`
            }
            body={
              query
                ? "Try a name, reg no., hub, or specialty."
                : dutyOnly
                  ? "Show all staff to update shift duty status."
                  : "Add a staff member to get started."
            }
            action={
              dutyOnly ? (
                <Button variant="outline" size="sm" onClick={() => updateUrl({ duty: null })}>
                  Show all {tab}s
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((m) => (
            <StaffCard
              key={m.id}
              member={m}
              zoneNames={(m.zoneIds ?? []).map((id) => zoneById.get(id)).filter((x): x is string => Boolean(x))}
              onDutyChange={updateDuty}
              onAccessToggle={handleAccessToggle}
              onEdit={(staff) => setEditDialog((d) => ({ open: true, member: staff, n: d.n + 1 }))}
              busy={busy === m.id}
            />
          ))}
        </div>
      )}

      <AddStaffDialog
        key={addDialog.n}
        open={addDialog.open}
        onOpenChange={(open) => setAddDialog((d) => ({ ...d, open }))}
        defaultRole={tab}
        onCreated={(m) => {
          setAdded((a) => [...a, m]);
          setTab(m.role as StaffRole);
          reloadAll();
        }}
      />

      <EditStaffDialog
        key={editDialog.n}
        member={editDialog.member}
        open={editDialog.open}
        onOpenChange={(open) => setEditDialog((d) => ({ ...d, open }))}
        onUpdated={(staff) => {
          setOverrides((o) => ({ ...o, [staff.id]: staff }));
          reloadAll();
        }}
      />

      {/* Revoke Login Confirmation Modal (Bug #4 safeguard) */}
      <Dialog open={Boolean(confirmRevoke)} onOpenChange={(o) => !o && setConfirmRevoke(null)}>
        <DialogContent className="gap-4 p-5 sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <AlertTriangle className="size-4 text-danger" />
              Revoke login access for {confirmRevoke?.name}?
            </DialogTitle>
            <DialogDescription>
              Deactivating account access immediately blocks <strong>{confirmRevoke?.name}</strong> from signing in or using the portal. If they are just finishing a shift or on leave, set their Duty Status to <strong>Off Duty</strong> instead.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="-mx-5 -mb-5 px-5">
            <Button variant="outline" onClick={() => setConfirmRevoke(null)}>
              Cancel
            </Button>
            {confirmRevoke && confirmRevoke.role !== "admin" && (
              <Button
                variant="secondary"
                onClick={() => {
                  const target = confirmRevoke;
                  setConfirmRevoke(null);
                  void updateDuty(target, "off_duty");
                }}
              >
                Mark Off Duty instead
              </Button>
            )}
            <Button
              className="bg-danger text-white hover:bg-danger-hover"
              onClick={() => {
                if (!confirmRevoke) return;
                const target = confirmRevoke;
                setConfirmRevoke(null);
                void applyAccess(target, false);
              }}
            >
              Revoke Login
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
