// Idempotent seed for the Supabase project (migration spec section 6, MVP spec section 8 + Platform Upgrade).
//   pnpm --filter web seed      (reads apps/web/.env.local)
//
// Catalogue rows and service zones are upserted, demo users are found by email or phone and reused
// so their ids never change, and bookings, patients, and leads are cleared and regenerated.
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { createClient, type SupabaseClient, type User as AuthUser } from "@supabase/supabase-js";
import { v4 as uuidv4, v5 as uuidv5 } from "uuid";
import { isNewSupabaseApiKey } from "../src/lib/supabase-keys";
import type { Address, BookingStatus, DutyStatus, Gender, Patient, PaymentMethod, Role, ServiceCode, SugarType } from "../src/lib/types";
import { FALLBACK_SERVICE_ZONES } from "../src/lib/zones";
import { DEMO_OTP, DEMO_PASSWORD } from "../src/server/demo";
import { SLOTS, addDays, istDateTime, istParts, slotStartMinutes } from "../src/server/time";
import {
  ADMIN,
  CUSTOMERS,
  DOCTORS,
  LEADS,
  NURSES,
  PACKAGES,
  RAHUL,
  RATING_COMMENTS,
  REPORTS,
  SERVICES,
  SYMPTOM_NOTES,
  type ClinicalProfile,
  type ReportTemplate,
  type SeedCustomer,
  type SeedStaff,
} from "./seed/data";
import { generateEcg, generateStethEnvelope } from "./seed/ecg";
import { createRng } from "./seed/random";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const CHUNK = 20;

/** Fixed namespace for stable ids derived from natural keys (package slugs, seed addresses, zones). */
const NIVAR_NAMESPACE = "6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03";
const stableId = (key: string) => uuidv5(key, NIVAR_NAMESPACE);

const r1 = (v: number) => Math.round(v * 10) / 10;
const iso = (d: Date) => d.toISOString();

function env(...names: string[]): string {
  for (const name of names) {
    const v = process.env[name];
    if (v) return v;
  }
  throw new Error(`${names[0]} is not set. Add it to apps/web/.env.local (see .env.example).`);
}

// ---------------------------------------------------------------------------
// Row shapes (snake_case, as inserted)
// ---------------------------------------------------------------------------
interface ProfileUpsert {
  id: string;
  role: Role;
  name: string;
  phone: string | null;
  email: string | null;
  gender: Gender | null;
  dob: string | null;
  addresses: Address[];
  specialization: string | null;
  qualifications: string | null;
  years_experience: number | null;
  registration_no: string | null;
  council_name: string | null;
  hpr_id: string | null;
  duty_status: DutyStatus;
  zone_ids: string[];
  base_location: { lat: number; lng: number; label: string } | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface SeededUser {
  id: string;
  name: string;
  role: Role;
}

interface SeededCustomer extends SeededUser {
  phone: string;
  gender: Gender;
  dob: Date | null;
  addresses: Address[];
}

interface SeededPackage {
  id: string;
  slug: string;
  serviceCodes: ServiceCode[];
  price: number;
}

interface TimelineRow {
  status: BookingStatus;
  at: string;
  by: string;
  note: string;
}

interface Vitals {
  recordedAt: string;
  temperatureF?: number;
  weightKg?: number;
  bpSystolic?: number;
  bpDiastolic?: number;
  sugarType?: SugarType;
  sugar?: number;
  heartRate: number;
  spo2?: number;
}

interface BookingDoc {
  id: string;
  code?: string;
  customer_id: string;
  patient_id: string | null;
  zone_id: string | null;
  patient: Patient;
  address: Address;
  package_id: string | null;
  service_codes: ServiceCode[];
  scheduled_date: string;
  slot: string;
  amount: number;
  payment: { status: "pending" | "paid" | "refunded"; method?: PaymentMethod; mode?: "prepaid" | "pay_at_visit"; txnId?: string; paidAt?: string };
  payment_mode: "prepaid" | "pay_at_visit";
  payment_expires_at: string | null;
  status: BookingStatus;
  nurse_id: string | null;
  doctor_id: string | null;
  timeline: TimelineRow[];
  nurse_location: { lat: number; lng: number; updatedAt: string } | null;
  vitals: Vitals | null;
  ecg: { samples: number[]; sampleRate: number; heartRate: number; rhythm: string | null; interpretation: string | null; doctorSignedOff?: boolean; capturedAt: string } | null;
  stethoscope: { heartRate: number; findings: string; samples: number[]; capturedAt: string } | null;
  report: (ReportTemplate & { publishedAt: string }) | null;
  rating: { score: number; comment: string; ratedAt: string } | null;
  notes: string;
  cancel_reason: string | null;
  follow_up_needed: boolean;
  highest_alert_severity: "none" | "warning" | "critical";
  news2_score: number | null;
  telemed_consent: { granted: boolean; consentedBy: "patient" | "guardian_proxy"; language: string; method: "rn_assisted_verbal"; capturedAt: string } | null;
  created_at: Date;
  updated_at: Date;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fail(context: string, error: unknown): never {
  const msg = error instanceof Error ? error.message : JSON.stringify(error);
  throw new Error(`${context}: ${msg}`);
}

async function insertChunked(sb: SupabaseClient, table: string, rows: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await sb.from(table).insert(rows.slice(i, i + CHUNK));
    if (error) fail(`insert ${table}`, error);
  }
}

/** PostgREST refuses an unfiltered delete; every row has a created_at so this matches them all. */
async function deleteAll(sb: SupabaseClient, table: string): Promise<void> {
  const { error } = await sb.from(table).delete().gte("created_at", "1970-01-01");
  if (error) fail(`delete ${table}`, error);
}

/** Find an existing auth user by email or phone by paging through auth.admin.listUsers. */
async function findAuthUser(sb: SupabaseClient, match: { email?: string; phone?: string }): Promise<AuthUser | null> {
  const email = match.email?.toLowerCase();
  const phone = match.phone?.replace(/^\+/, "");
  for (let page = 1; ; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail("auth.admin.listUsers", error);
    const hit = data.users.find((u) => (email && u.email?.toLowerCase() === email) || (phone && u.phone === phone));
    if (hit) return hit;
    if (!data.nextPage) return null;
  }
}

async function ensureAuthUser(
  sb: SupabaseClient,
  profilesByEmail: Map<string, string>,
  profilesByPhone: Map<string, string>,
  spec: { email?: string; phone?: string; name: string; role: Role },
): Promise<string> {
  const email = spec.email?.toLowerCase();
  const existing = (email && profilesByEmail.get(email)) || (spec.phone && profilesByPhone.get(spec.phone));
  if (existing) return existing;

  const attrs =
    spec.role === "customer"
      ? { phone: `+91${spec.phone}`, phone_confirm: true, app_metadata: { role: "customer" }, user_metadata: { name: spec.name } }
      : { email, password: DEMO_PASSWORD, email_confirm: true, app_metadata: { role: spec.role }, user_metadata: { name: spec.name, role: spec.role } };
  const { data, error } = await sb.auth.admin.createUser(attrs);
  if (!error && data.user) return data.user.id;

  const found = await findAuthUser(sb, { email, phone: spec.phone ? `91${spec.phone}` : undefined });
  if (found) return found.id;
  return fail(`auth.admin.createUser ${email ?? spec.phone}`, error ?? new Error("no user returned"));
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------
export async function runSeed({ log = console.log, now = new Date() }: { log?: (line: string) => void; now?: Date } = {}) {
  const url = env("NEXT_PUBLIC_SUPABASE_URL");
  const secretKey = env("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY");
  const sb = createClient(url, secretKey, {
    accessToken: async () => (isNewSupabaseApiKey(secretKey) ? "" : secretKey),
  });
  const sbAuth = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const rng = createRng(20261012);
  const { date: today, minutes: nowMin } = istParts(now);
  const tomorrow = addDays(today, 1);

  // ---------- service zones ----------
  const zoneIdBySlug = new Map<string, string>();
  {
    const { data: existingZones, error: loadZoneErr } = await sb.from("service_zones").select("id, slug");
    if (loadZoneErr) fail("select service_zones", loadZoneErr);
    for (const z of (existingZones ?? []) as { id: string; slug: string }[]) zoneIdBySlug.set(z.slug, z.id);
    for (const z of FALLBACK_SERVICE_ZONES) {
      const id = zoneIdBySlug.get(z.slug) ?? stableId(`zone:${z.slug}`);
      const { error } = await sb.from("service_zones").upsert(
        {
          id,
          slug: z.slug,
          name: z.name,
          city: z.city,
          pincodes: z.pincodes,
          match_mode: z.matchMode,
          approved_localities: z.approvedLocalities,
          center_lat: z.centerLat,
          center_lng: z.centerLng,
          radius_km: z.radiusKm,
          is_active: z.isActive,
          express_enabled: z.expressEnabled,
          sort_order: z.sortOrder,
        },
        { onConflict: "slug" },
      );
      if (error) fail(`upsert service_zone ${z.slug}`, error);
      zoneIdBySlug.set(z.slug, id);
    }
  }
  const activeZoneIds = FALLBACK_SERVICE_ZONES.filter((z) => z.isActive)
    .map((z) => zoneIdBySlug.get(z.slug))
    .filter((id): id is string => Boolean(id));
  const hsrZoneId = zoneIdBySlug.get("hsr-layout-core") ?? null;

  // ---------- catalog ----------
  {
    const rows = SERVICES.map((s) => ({
      code: s.code,
      name: s.name,
      short_name: s.shortName,
      description: s.description,
      price: s.price,
      duration_min: s.durationMin,
      requires_device: s.requiresDevice,
      icon: s.icon,
      category: s.category,
      pricing_mode: s.pricingMode,
      requires_rx: s.requiresRx,
      is_active: s.isActive,
      sort_order: s.sortOrder,
    }));
    const { error } = await sb.from("services").upsert(rows, { onConflict: "code" });
    if (error) fail("upsert services", error);
  }
  const priceOf = Object.fromEntries(SERVICES.map((s) => [s.code, s.price])) as Record<string, number>;

  const packages: SeededPackage[] = [];
  {
    const { data: existing, error } = await sb.from("packages").select("id, slug");
    if (error) fail("select packages", error);
    const idBySlug = new Map((existing ?? []).map((p: { id: string; slug: string }) => [p.slug, p.id]));
    for (const p of PACKAGES) {
      const id = idBySlug.get(p.slug) ?? stableId(`package:${p.slug}`);
      const row = {
        id,
        slug: p.slug,
        name: p.name,
        tagline: p.tagline,
        description: p.description,
        service_codes: p.serviceCodes,
        price: p.price,
        mrp: p.mrp,
        popular: p.popular,
        is_active: true,
        sort_order: p.sortOrder,
      };
      const { error: upsertError } = await sb.from("packages").upsert(row, { onConflict: "id" });
      if (upsertError) fail(`upsert package ${p.slug}`, upsertError);
      packages.push({ id, slug: p.slug, serviceCodes: p.serviceCodes, price: p.price });
    }
  }
  const pkgBySlug = Object.fromEntries(packages.map((p) => [p.slug, p])) as Record<string, SeededPackage>;

  // ---------- users ----------
  const { data: profileRows, error: profilesError } = await sb.from("profiles").select("id, email, phone");
  if (profilesError) fail("select profiles", profilesError);
  const profilesByEmail = new Map<string, string>();
  const profilesByPhone = new Map<string, string>();
  for (const p of (profileRows ?? []) as { id: string; email: string | null; phone: string | null }[]) {
    if (p.email) profilesByEmail.set(p.email.toLowerCase(), p.id);
    if (p.phone) profilesByPhone.set(p.phone, p.id);
  }

  const profileUpserts: ProfileUpsert[] = [];
  const staffCreated = iso(new Date(now.getTime() - 120 * DAY));

  async function seedStaff(u: SeedStaff, role: Role): Promise<SeededUser> {
    const id = await ensureAuthUser(sbAuth, profilesByEmail, profilesByPhone, { email: u.email, name: u.name, role });
    profileUpserts.push({
      id,
      role,
      name: u.name,
      phone: u.phone,
      email: u.email.toLowerCase(),
      gender: u.gender,
      dob: null,
      addresses: [],
      specialization: u.specialization ?? null,
      qualifications: u.qualifications ?? null,
      years_experience: u.yearsExperience ?? null,
      registration_no: u.registrationNo ?? null,
      council_name: u.councilName ?? null,
      hpr_id: u.hprId ?? null,
      duty_status: u.dutyStatus ?? "available",
      zone_ids: role === "nurse" ? activeZoneIds : [],
      base_location: u.baseLocation ?? null,
      is_active: true,
      created_at: staffCreated,
      updated_at: staffCreated,
    });
    return { id, name: u.name, role };
  }

  async function seedCustomer(c: SeedCustomer, daysAgo: number): Promise<SeededCustomer> {
    const id = await ensureAuthUser(sbAuth, profilesByEmail, profilesByPhone, { phone: c.phone, name: c.name, role: "customer" });
    const created = iso(new Date(now.getTime() - daysAgo * DAY));
    const addresses: Address[] = c.addresses.map((a, i) => ({ ...a, id: stableId(`address:${c.phone}:${i}`) }));
    profileUpserts.push({
      id,
      role: "customer",
      name: c.name,
      phone: c.phone,
      email: null,
      gender: c.gender,
      dob: c.dob,
      addresses,
      specialization: null,
      qualifications: null,
      years_experience: null,
      registration_no: null,
      council_name: null,
      hpr_id: null,
      duty_status: "available",
      zone_ids: [],
      base_location: null,
      is_active: true,
      created_at: created,
      updated_at: created,
    });
    return { id, name: c.name, role: "customer", phone: c.phone, gender: c.gender, dob: c.dob ? new Date(`${c.dob}T00:00:00Z`) : null, addresses };
  }

  const admin = await seedStaff(ADMIN, "admin");
  const doctors: SeededUser[] = [];
  for (const d of DOCTORS) doctors.push(await seedStaff(d, "doctor"));
  const nurses: SeededUser[] = [];
  for (const n of NURSES) nurses.push(await seedStaff(n, "nurse"));
  const rahul = await seedCustomer(RAHUL, 45);
  const customers: SeededCustomer[] = [];
  for (const [i, c] of CUSTOMERS.entries()) customers.push(await seedCustomer(c, 60 - i * 4));

  // Clear operational tables cleanly (using purge RPC when present so immutable signed clinical_reports cascade safely).
  {
    const { error } = await sb.rpc("purge_bookings_for_cleanup", { p_ids: null });
    if (error) {
      if (error.code === "PGRST202" || /purge_bookings_for_cleanup/i.test(error.message ?? "")) {
        await deleteAll(sb, "bookings");
      } else {
        fail("rpc purge_bookings_for_cleanup", error);
      }
    }
  }
  // Clear camp operational tables if migration 20261205000000 is applied (gracefully ignored otherwise).
  {
    const { error } = await sb.rpc("purge_camp_data_for_cleanup", { p_camp_ids: null });
    if (error && error.code !== "PGRST202" && !/purge_camp_data_for_cleanup/i.test(error.message ?? "")) {
      fail("rpc purge_camp_data_for_cleanup", error);
    }
  }
  await deleteAll(sb, "leads");
  await deleteAll(sb, "patients");
  await deleteAll(sb, "file_objects");

  {
    const { error } = await sb.from("profiles").upsert(profileUpserts, { onConflict: "id" });
    if (error) fail("upsert profiles", error);
  }

  // ---------- normalized patients ----------
  const patientIdByKey = new Map<string, string>();
  const patientRows: Record<string, unknown>[] = [];
  for (const c of [rahul, ...customers]) {
    const age = c.dob ? Math.floor((now.getTime() - c.dob.getTime()) / (365.25 * DAY)) : 35;
    const pid = stableId(`patient:${c.phone}:self`);
    patientIdByKey.set(`${c.id}|${c.name.toLowerCase()}|self`, pid);
    patientRows.push({
      id: pid,
      account_user_id: c.id,
      full_name: c.name,
      dob: c.dob ? c.dob.toISOString().slice(0, 10) : null,
      age,
      gender: c.gender,
      relation: "self",
      phone: c.phone,
      allergies: c.phone === RAHUL.phone ? [{ substance: "Penicillin", reaction: "Mild rash", severity: "moderate" }] : [],
      chronic_conditions: c.phone === RAHUL.phone ? ["Essential Hypertension"] : [],
      current_medications: c.phone === RAHUL.phone ? [{ medicine: "Telmisartan 40 mg", dosage: "1 tab", frequency: "OD morning" }] : [],
    });
  }
  const rohan = customers.find((c) => c.name === "Rohan Gupta");
  if (rohan) {
    const pid = stableId(`patient:${rohan.phone}:parent:sunita`);
    patientIdByKey.set(`${rohan.id}|sunita gupta|parent`, pid);
    patientRows.push({
      id: pid,
      account_user_id: rohan.id,
      full_name: "Sunita Gupta",
      age: 62,
      gender: "female",
      relation: "parent",
      chronic_conditions: ["Type 2 Diabetes"],
      allergies: [],
      current_medications: [{ medicine: "Metformin 500 mg", dosage: "1 tab", frequency: "BD" }],
    });
  }
  const sneha = customers.find((c) => c.name === "Sneha Iyer");
  if (sneha) {
    const pid = stableId(`patient:${sneha.phone}:spouse:karthik`);
    patientIdByKey.set(`${sneha.id}|karthik iyer|spouse`, pid);
    patientRows.push({
      id: pid,
      account_user_id: sneha.id,
      full_name: "Karthik Iyer",
      age: 36,
      gender: "male",
      relation: "spouse",
      allergies: [],
      chronic_conditions: [],
      current_medications: [],
    });
  }
  await insertChunked(sb, "patients", patientRows);

  const [ananya, vikram] = doctors;
  const [priya, kavya, meera] = nurses;

  // ---------- booking builder ----------
  const slotLoad = new Map<string, number>();
  const occupy = (date: string, slot: string) => slotLoad.set(`${date}|${slot}`, (slotLoad.get(`${date}|${slot}`) ?? 0) + 1);
  const load = (date: string, slot: string) => slotLoad.get(`${date}|${slot}`) ?? 0;
  const bookings: BookingDoc[] = [];

  const patientFor = (customer: SeededCustomer): Patient => {
    const age = customer.dob ? Math.floor((now.getTime() - customer.dob.getTime()) / (365.25 * DAY)) : 35;
    if (customer.name === "Rohan Gupta" && rng.chance(0.5)) {
      return { name: "Sunita Gupta", age: 62, gender: "female", relation: "parent" };
    }
    if (customer.name === "Sneha Iyer" && rng.chance(0.3)) {
      return { name: "Karthik Iyer", age: 36, gender: "male", relation: "spouse" };
    }
    return { name: customer.name, age, gender: customer.gender, relation: "self" };
  };

  type Purchase = { pkg?: SeededPackage; codes?: ServiceCode[] };
  const choosePurchase = (): Purchase => {
    const roll = rng.next();
    if (roll < 0.35) return { pkg: pkgBySlug["heart-check"] };
    if (roll < 0.55) return { pkg: pkgBySlug["complete-home-checkup"] };
    if (roll < 0.72) return { pkg: pkgBySlug["essential-vitals"] };
    if (roll < 0.87) return { pkg: pkgBySlug["diabetes-care"] };
    const options: ServiceCode[][] = [["BP", "SUGAR", "HR"], ["ECG", "HR", "CONSULT"], ["BP", "HR", "SPO2", "CONSULT"], ["ECG", "STETH", "CONSULT"]];
    return { codes: rng.pick(options) };
  };

  const pickProfile = (codes: ServiceCode[]): ClinicalProfile => {
    if (codes.includes("SUGAR") && rng.chance(0.28)) return "diabetes";
    if (codes.includes("BP") && rng.chance(0.28)) return "hypertension";
    if (rng.chance(0.08)) return "tachycardia";
    return "normal";
  };

  const pickTemplate = (profile: ClinicalProfile, codes: ServiceCode[]): ReportTemplate => {
    const list = REPORTS[profile];
    if (profile === "normal") return codes.includes("ECG") ? list[0] : list[1];
    return rng.pick(list);
  };

  function makeVitals(codes: ServiceCode[], profile: ClinicalProfile, template: ReportTemplate, at: Date): Vitals {
    const v: Vitals = { recordedAt: iso(at), temperatureF: r1(rng.float(97.6, 98.9)), heartRate: 0 };
    if (rng.chance(0.6)) v.weightKg = r1(rng.float(52, 88));
    if (codes.includes("BP")) {
      if (profile === "hypertension") {
        v.bpSystolic = rng.int(142, 162);
        v.bpDiastolic = rng.int(90, 102);
      } else {
        v.bpSystolic = rng.int(108, 128);
        v.bpDiastolic = rng.int(68, 84);
      }
    }
    if (codes.includes("SUGAR")) {
      const prediabetic = template.diagnosis.startsWith("Impaired fasting");
      const sugarType: SugarType = prediabetic ? "fasting" : rng.pick<SugarType>(["fasting", "random", "pp"]);
      v.sugarType = sugarType;
      const ranges: Partial<Record<SugarType, [number, number]>> =
        profile === "diabetes"
          ? prediabetic
            ? { fasting: [102, 122] }
            : { fasting: [132, 178], random: [185, 248], pp: [195, 262] }
          : { fasting: [78, 98], random: [92, 136], pp: [104, 138] };
      const [lo, hi] = ranges[sugarType] ?? [78, 98];
      v.sugar = rng.int(lo, hi);
    }
    v.heartRate = profile === "tachycardia" ? rng.int(104, 118) : rng.int(62, 88);
    if (codes.includes("SPO2")) v.spo2 = rng.int(96, 99);
    return v;
  }

  function adaptSummary(summary: string, codes: ServiceCode[]): string {
    return summary
      .split(/(?<=\.)\s+/)
      .filter((s) => (codes.includes("ECG") || !/ECG/.test(s)) && (codes.includes("STETH") || !/Heart sounds|murmur/i.test(s)))
      .join(" ");
  }

  function rhythmFor(hr: number): { rhythm: string; interpretation: string; doctorSignedOff: boolean } {
    if (hr > 100) return { rhythm: "Sinus tachycardia", interpretation: `Sinus tachycardia at ${hr} bpm. Reviewed by doctor.`, doctorSignedOff: true };
    if (hr < 60) return { rhythm: "Sinus bradycardia", interpretation: `Sinus bradycardia at ${hr} bpm. Reviewed by doctor.`, doctorSignedOff: true };
    return { rhythm: "Normal sinus rhythm", interpretation: `Normal sinus rhythm at ${hr} bpm. Reviewed by doctor.`, doctorSignedOff: true };
  }

  type FinalStatus = "completed" | "cancelled" | "testing" | "assigned" | "confirmed" | "pending_payment";
  interface BuildOpts {
    customer: SeededCustomer;
    date: string;
    slot: string;
    finalStatus: FinalStatus;
    nurse?: SeededUser;
    doctor?: SeededUser;
    purchase?: Purchase;
    profile?: ClinicalProfile;
    template?: ReportTemplate;
    addressIndex?: number;
    createdAt?: Date;
    cancelFrom?: "pending_payment" | "confirmed";
    ratingScore?: number;
  }

  function build({ customer, date, slot, finalStatus, nurse, doctor, purchase, profile, template, addressIndex = 0, createdAt, cancelFrom, ratingScore }: BuildOpts): BookingDoc {
    const address = customer.addresses[Math.min(addressIndex, customer.addresses.length - 1)];
    const { pkg, codes: rawCodes } = purchase ?? choosePurchase();
    const codes = pkg ? pkg.serviceCodes : (rawCodes as ServiceCode[]);
    const amount = pkg ? pkg.price : codes.reduce((s, c) => s + (priceOf[c] ?? 0), 0);
    const slotStart = istDateTime(date, slot.slice(0, 5));
    const created = createdAt ?? new Date(Math.min(now.getTime() - 10 * MIN, slotStart.getTime() - rng.float(3 * HOUR, 40 * HOUR)));
    const method = rng.pick<PaymentMethod>(["upi", "upi", "upi", "card", "netbanking"]);
    const patient = patientFor(customer);
    const patientId = patientIdByKey.get(`${customer.id}|${patient.name.toLowerCase()}|${patient.relation}`) ?? null;
    const timeline: TimelineRow[] = [{ status: "pending_payment", at: iso(created), by: customer.name, note: "Booking placed" }];
    const doc: BookingDoc = {
      id: uuidv4(),
      customer_id: customer.id,
      patient_id: patientId,
      zone_id: address.pincode === "560102" ? hsrZoneId : null,
      patient,
      address: { id: address.id, label: address.label, line1: address.line1, area: address.area, city: address.city, pincode: address.pincode, lat: address.lat, lng: address.lng },
      package_id: pkg?.id ?? null,
      service_codes: codes,
      scheduled_date: date,
      slot,
      amount,
      payment: { status: "pending", mode: "prepaid" },
      payment_mode: "prepaid",
      payment_expires_at: finalStatus === "pending_payment" ? iso(new Date(created.getTime() + 15 * MIN)) : null,
      status: "pending_payment",
      nurse_id: null,
      doctor_id: null,
      timeline,
      nurse_location: null,
      vitals: null,
      ecg: null,
      stethoscope: null,
      report: null,
      rating: null,
      notes: rng.pick(SYMPTOM_NOTES),
      cancel_reason: null,
      follow_up_needed: false,
      highest_alert_severity: "none",
      news2_score: 0,
      telemed_consent: null,
      created_at: created,
      updated_at: created,
    };
    const step = (status: BookingStatus, rawAt: Date, by: string, note: string) => {
      const at = new Date(Math.min(rawAt.getTime(), now.getTime() - MIN));
      timeline.push({ status, at: iso(at), by, note });
      doc.status = status;
      doc.updated_at = at;
    };

    if (finalStatus === "pending_payment" || cancelFrom === "pending_payment") {
      if (finalStatus === "cancelled") step("cancelled", new Date(created.getTime() + rng.int(20, 300) * MIN), customer.name, "Booking cancelled: payment not completed");
      return doc;
    }

    const paidAt = new Date(created.getTime() + rng.int(1, 4) * MIN);
    doc.payment = { status: "paid", method, mode: "prepaid", txnId: `NVPAY${paidAt.getTime().toString(36).toUpperCase()}${rng.int(100, 999)}`, paidAt: iso(paidAt) };
    const methodLabel: Record<string, string> = { upi: "UPI", card: "card", netbanking: "net banking" };
    step("confirmed", paidAt, customer.name, `Payment received via ${methodLabel[method]}`);
    if (finalStatus === "confirmed") return doc;

    if (finalStatus === "cancelled" && cancelFrom === "confirmed") {
      const byAdmin = rng.chance(0.3);
      step(
        "cancelled",
        new Date(paidAt.getTime() + rng.int(30, 600) * MIN),
        byAdmin ? admin.name : customer.name,
        byAdmin ? "Booking cancelled by Nivar: patient unreachable" : rng.pick(["Booking cancelled: travelling that day", "Booking cancelled: will reschedule next week"]),
      );
      doc.payment.status = "refunded";
      doc.cancel_reason = "Customer request";
      return doc;
    }

    if (!nurse || !doctor) throw new Error(`Booking for ${customer.name} on ${date} needs a nurse and a doctor to reach ${finalStatus}`);
    const assignedAt = new Date(Math.min(paidAt.getTime() + rng.int(10, 90) * MIN, now.getTime() - 2 * MIN));
    doc.nurse_id = nurse.id;
    doc.doctor_id = doctor.id;
    step("assigned", assignedAt, admin.name, `${nurse.name} assigned as your nurse, ${doctor.name} as your doctor`);
    if (finalStatus === "assigned") return doc;

    const enRoute = new Date(Math.max(assignedAt.getTime() + MIN, slotStart.getTime() - rng.int(20, 35) * MIN));
    step("en_route", enRoute, nurse.name, "Nurse is on the way");
    const arrived = new Date(Math.max(enRoute.getTime() + 15 * MIN, slotStart.getTime() + rng.int(-5, 12) * MIN));
    step("arrived", arrived, nurse.name, `${nurse.name.split(" ")[0]} has arrived at your home`);
    doc.nurse_location = { lat: address.lat, lng: address.lng, updatedAt: iso(arrived) };
    const testing = new Date(arrived.getTime() + rng.int(3, 6) * MIN);
    step("testing", testing, nurse.name, "Tests in progress");

    const prof = profile ?? pickProfile(codes);
    const tpl = template ?? pickTemplate(prof, codes);
    const vitalsAt = new Date(testing.getTime() + rng.int(4, 9) * MIN);
    const vitals = makeVitals(codes, prof, tpl, vitalsAt);
    doc.vitals = vitals;
    const hr = vitals.heartRate;
    if (codes.includes("ECG")) {
      doc.ecg = { samples: generateEcg({ heartRate: hr, seed: rng.int(1, 1e9) }), sampleRate: 250, heartRate: hr, ...rhythmFor(hr), capturedAt: iso(new Date(vitalsAt.getTime() + 3 * MIN)) };
    }
    if (codes.includes("STETH")) {
      doc.stethoscope = {
        heartRate: hr,
        findings: prof === "tachycardia" ? "S1 S2 normal, rapid regular rhythm, no murmurs. Lungs clear." : "S1 S2 normal, no murmurs or added sounds. Lungs clear bilaterally.",
        samples: generateStethEnvelope({ heartRate: hr, seed: rng.int(1, 1e9) }),
        capturedAt: iso(new Date(vitalsAt.getTime() + 6 * MIN)),
      };
    }
    if (finalStatus === "testing") {
      doc.vitals = { recordedAt: vitals.recordedAt, bpSystolic: vitals.bpSystolic, bpDiastolic: vitals.bpDiastolic, heartRate: hr };
      doc.ecg = null;
      doc.stethoscope = null;
      return doc;
    }

    const consult = new Date(testing.getTime() + rng.int(16, 24) * MIN);
    doc.telemed_consent = { granted: true, consentedBy: "patient", language: "English", method: "rn_assisted_verbal", capturedAt: iso(consult) };
    step("consult", consult, nurse.name, `Video consult started with ${doctor.name}`);
    const reporting = new Date(consult.getTime() + rng.int(9, 15) * MIN);
    step("reporting", reporting, doctor.name, `${doctor.name} is preparing your report`);
    const published = new Date(reporting.getTime() + rng.int(6, 14) * MIN);
    doc.report = {
      diagnosis: tpl.diagnosis,
      summary: adaptSummary(tpl.summary, codes),
      prescription: tpl.prescription,
      advice: tpl.advice,
      followUp: tpl.followUp,
      publishedAt: iso(published),
    };
    doc.follow_up_needed = Boolean(tpl.followUp && !/annual|6 months/i.test(tpl.followUp));
    step("completed", published, doctor.name, "Report published");
    const score = ratingScore ?? (rng.chance(0.78) ? rng.pick([5, 5, 5, 4, 4, 3]) : null);
    if (score) doc.rating = { score, comment: rng.pick(RATING_COMMENTS[score]), ratedAt: iso(new Date(published.getTime() + rng.int(30, 600) * MIN)) };
    return doc;
  }

  const add = (doc: BookingDoc) => {
    occupy(doc.scheduled_date, doc.slot);
    bookings.push(doc);
    return doc;
  };

  // ---------- Rahul: three completed visits, nothing active ----------
  const rahulStory: { days: number; slot: string; pkg: string; profile: ClinicalProfile; template: ReportTemplate; score: number }[] = [
    { days: 26, slot: "08:00-09:00", pkg: "heart-check", profile: "hypertension", template: REPORTS.hypertension[0], score: 5 },
    {
      days: 11,
      slot: "09:00-10:00",
      pkg: "essential-vitals",
      profile: "normal",
      score: 5,
      template: {
        diagnosis: "Essential hypertension, well controlled on treatment",
        summary: "Follow-up visit. Blood pressure is now within target on Telmisartan 40 mg. Sugar, heart rate and oxygen saturation are normal.",
        prescription: [{ medicine: "Telmisartan 40 mg (Telma 40)", dosage: "1 tablet", frequency: "Once daily, morning", duration: "60 days", notes: "Continue the same dose" }],
        advice: ["Keep up the daily walks", "Continue the low-salt diet", "Check BP at home twice a week"],
        followUp: "Review in 2 months",
      },
    },
    { days: 4, slot: "07:00-08:00", pkg: "complete-home-checkup", profile: "normal", template: REPORTS.normal[0], score: 4 },
  ];
  for (const s of rahulStory) {
    const date = addDays(today, -s.days);
    add(build({ customer: rahul, date, slot: s.slot, finalStatus: "completed", nurse: priya, doctor: ananya, purchase: { pkg: pkgBySlug[s.pkg] }, profile: s.profile, template: s.template, ratingScore: s.score }));
  }

  // ---------- history: last 30 days, other customers ----------
  const pairs: [SeededUser, SeededUser][] = [[priya, ananya], [kavya, vikram], [meera, ananya], [kavya, ananya], [meera, vikram], [priya, vikram]];
  const HISTORY = 38;
  for (let i = 0; i < HISTORY; i++) {
    const daysAgo = 1 + Math.floor((i * 29) / HISTORY) + (rng.chance(0.3) ? 1 : 0);
    const date = addDays(today, -Math.min(daysAgo, 30));
    let slot = rng.pick(SLOTS);
    for (let k = 0; k < 5 && load(date, slot) >= 2; k++) slot = rng.pick(SLOTS);
    const customer = customers[i % customers.length];
    const [nurse, doctor] = rng.pick(pairs);
    const cancelled = i % 9 === 4;
    add(
      build({
        customer,
        date,
        slot,
        nurse,
        doctor,
        addressIndex: rng.int(0, customer.addresses.length - 1),
        finalStatus: cancelled ? "cancelled" : "completed",
        cancelFrom: cancelled ? rng.pick<"pending_payment" | "confirmed">(["pending_payment", "confirmed"]) : undefined,
      }),
    );
  }

  // ---------- today ----------
  const isFuture = (slot: string) => slotStartMinutes(slot) > nowMin + 20;
  const futureToday = SLOTS.filter(isFuture);
  const pastToday = SLOTS.filter((s) => slotStartMinutes(s) + 120 <= nowMin);
  const freeSlot = (date: string, candidates: string[], max = 1) => candidates.find((s) => load(date, s) < max);

  if (pastToday.length >= 2) {
    add(build({ customer: customers[1], date: today, slot: pastToday[0], finalStatus: "completed", nurse: meera, doctor: vikram }));
    add(build({ customer: customers[4], date: today, slot: pastToday[Math.min(2, pastToday.length - 1)], finalStatus: "completed", nurse: kavya, doctor: ananya, purchase: { pkg: pkgBySlug["heart-check"] } }));
  }

  const currentSlot = SLOTS.find((s) => slotStartMinutes(s) <= nowMin && nowMin < slotStartMinutes(s) + 60);
  if (currentSlot) {
    add(build({ customer: customers[3], date: today, slot: currentSlot, finalStatus: "testing", nurse: kavya, doctor: vikram, purchase: { pkg: pkgBySlug["complete-home-checkup"] }, createdAt: new Date(now.getTime() - 26 * HOUR) }));
  }

  const priyaSlots =
    futureToday.length >= 2
      ? [futureToday[Math.min(1, futureToday.length - 1)], futureToday[futureToday.length - 1]]
      : futureToday.length === 1
        ? [SLOTS[SLOTS.length - 2], futureToday[0]]
        : SLOTS.slice(-2);
  add(build({ customer: customers[0], date: today, slot: priyaSlots[0], finalStatus: "assigned", nurse: priya, doctor: ananya, purchase: { pkg: pkgBySlug["heart-check"] }, createdAt: new Date(now.getTime() - 20 * HOUR) }));
  add(build({ customer: customers[2], date: today, slot: priyaSlots[1], finalStatus: "assigned", nurse: priya, doctor: ananya, addressIndex: 1, purchase: { pkg: pkgBySlug["diabetes-care"] }, createdAt: new Date(now.getTime() - 9 * HOUR) }));

  const unassignedToday = freeSlot(today, futureToday);
  add(
    build({
      customer: customers[5],
      date: unassignedToday ? today : tomorrow,
      slot: unassignedToday ?? "10:00-11:00",
      finalStatus: "confirmed",
      addressIndex: 0,
      purchase: { pkg: pkgBySlug["complete-home-checkup"] },
      createdAt: new Date(now.getTime() - 3 * HOUR),
    }),
  );
  add(build({ customer: customers[3], date: tomorrow, slot: "08:00-09:00", finalStatus: "confirmed", addressIndex: 1, purchase: { pkg: pkgBySlug["heart-check"] }, createdAt: new Date(now.getTime() - 50 * MIN) }));

  add(build({ customer: customers[4], date: tomorrow, slot: "11:00-12:00", finalStatus: "assigned", nurse: meera, doctor: vikram, purchase: { pkg: pkgBySlug["diabetes-care"] }, createdAt: new Date(now.getTime() - 5 * HOUR) }));
  add(build({ customer: customers[5], date: tomorrow, slot: "17:00-18:00", finalStatus: "pending_payment", addressIndex: 1, purchase: { codes: ["BP", "SUGAR", "HR"] }, createdAt: new Date(now.getTime() - 35 * MIN) }));

  // ---------- codes in creation order ----------
  bookings.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  const rows = bookings.map((b, i) => ({ ...b, code: `NV-${1001 + i}`, created_at: iso(b.created_at), updated_at: iso(b.updated_at) }));
  await insertChunked(sb, "bookings", rows);
  {
    const { error } = await sb.rpc("reset_booking_codes", { p_next: 1001 + bookings.length });
    if (error) fail("rpc reset_booking_codes", error);
  }

  await insertChunked(
    sb,
    "leads",
    LEADS.map((l, i) => {
      const createdAt = new Date(now.getTime() - (i * 2 + 1) * DAY + rng.int(0, 600) * MIN);
      return {
        name: l.name,
        phone: l.phone,
        city: l.city,
        message: l.message,
        status: l.status,
        lead_type: l.leadType,
        area: l.area ?? null,
        pincode: l.pincode ?? null,
        service_category: l.serviceCategory ?? null,
        who_for: l.whoFor ?? null,
        preferred_language: l.preferredLanguage ?? null,
        sla_due_at: iso(new Date(createdAt.getTime() + 30 * MIN)),
        created_at: iso(createdAt),
        updated_at: iso(createdAt),
      };
    }),
  );

  // ---------- Salarpuria Sanctity Society Health Camp Demo Seed ----------
  let campSeedCount = 0;
  {
    const { data: campRow, error: campErr } = await sb
      .from("camps")
      .select("id, slug, booking_code_prefix, camp_date")
      .eq("slug", "salarpuria-sanctity")
      .maybeSingle();

    if (campErr && campErr.code !== "42P01" && campErr.code !== "PGRST205") {
      fail("select camps(salarpuria-sanctity)", campErr);
    }

    if (campRow?.id) {
      const campId = campRow.id as string;
      const [{ data: slotRows }, { data: catalogRows }] = await Promise.all([
        sb
          .from("camp_slots")
          .select("id, label, slot_date, start_time")
          .eq("camp_id", campId)
          .eq("is_active", true)
          .order("slot_date", { ascending: true })
          .order("start_time", { ascending: true }),
        sb
          .from("camp_catalog_items")
          .select("id, code, name, camp_price")
          .eq("camp_id", campId)
          .eq("is_active", true),
      ]);

      const slots = (slotRows ?? []) as Array<{ id: string; label: string; slot_date: string; start_time: string }>;
      const itemByCode = new Map(
        ((catalogRows ?? []) as Array<{ id: string; code: string; name: string; camp_price: number }>).map((i) => [
          i.code,
          i,
        ]),
      );

      if (slots.length >= 6 && itemByCode.size > 0) {
        const makeSamplePdf = (bookingCode: string, patientName: string): Buffer => {
          const text = `Nivar Health - Diagnostic Report (${bookingCode}) - ${patientName}`;
          const stream = `BT /F1 12 Tf 48 720 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
          const pdf = [
            "%PDF-1.4",
            "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
            "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
            "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
            `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
            "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
            "xref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000241 00000 n \n0000000380 00000 n \n",
            "trailer << /Size 6 /Root 1 0 R >>\nstartxref\n450\n%%EOF\n",
          ].join("\n");
          return Buffer.from(pdf, "utf8");
        };

        type DemoCampResident = {
          phone: string;
          name: string;
          age: number;
          gender: Gender;
          email?: string;
          tower: string;
          flat: string;
          slotIdx: number | null;
          isWalkIn?: boolean;
          wantsConsult: boolean;
          fastingPlan: "fasting" | "after_breakfast" | "not_sure";
          source: string;
          utmSource?: string;
          homeVisitWaitlist?: boolean;
          homeVisitInterests?: string[];
          preRegCodes: string[];
          consultAddonCodes?: string[];
          targetStatus:
            | "confirmed"
            | "checked_in"
            | "vitals_done"
            | "doctor_consulted"
            | "blood_drawn"
            | "samples_in_lab"
            | "report_ready"
            | "completed"
            | "no_show";
          earlyOverride?: boolean;
          arrivalVarianceMin?: number;
          vitals?: {
            spo2: number;
            weightKg: number;
            heightCm?: number;
            bpSystolic: number;
            bpDiastolic: number;
            heartRateBpm: number;
            temperatureF: number;
            sugarMgDl: number;
            sugarType: SugarType;
            hasRedFlag?: boolean;
            redFlagCodes?: string[];
            nurseNotes?: string;
          };
          consultSummary?: string;
          tubeId?: string;
          qxlOrderRef?: string;
          inBatch1?: boolean;
          uploadReport?: boolean;
          reportViewed?: boolean;
          paidMethod?: "upi" | "cash";
        };

        // Leave Rahul (9876543210) and spare test numbers unregistered so fresh registration & tests work cleanly.
        const demoResidents: DemoCampResident[] = [
          {
            phone: "9845100101",
            name: "Ananya Krishnan",
            age: 38,
            gender: "female",
            email: "ananya.k@example.com",
            tower: "Tower A",
            flat: "A-402",
            slotIdx: 0,
            wantsConsult: true,
            fastingPlan: "fasting",
            source: "rwa_whatsapp",
            utmSource: "rwa_whatsapp",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Senior / Parent Care", "Lab Home Pickup"],
            preRegCodes: ["PKG_COMPLETE_WELLNESS"],
            targetStatus: "completed",
            arrivalVarianceMin: -4,
            vitals: {
              spo2: 99,
              weightKg: 61.5,
              heightCm: 164,
              bpSystolic: 118,
              bpDiastolic: 76,
              heartRateBpm: 72,
              temperatureF: 98.2,
              sugarMgDl: 92,
              sugarType: "fasting",
              nurseNotes: "Fasting 11 hours, calm seated reading.",
            },
            consultSummary: "Fasting wellness check appropriate. Reviewed vitamin D & thyroid history; cleared for full draw.",
            tubeId: "SS-TUBE-001",
            qxlOrderRef: "QXL-ORD-8801",
            inBatch1: true,
            uploadReport: true,
            reportViewed: true,
            paidMethod: "upi",
          },
          {
            phone: "9845100102",
            name: "Rajeshwar Nair",
            age: 64,
            gender: "male",
            email: "rajeshwar.nair@example.com",
            tower: "Tower B",
            flat: "B-904",
            slotIdx: 0,
            wantsConsult: true,
            fastingPlan: "fasting",
            source: "rwa_whatsapp",
            utmSource: "rwa_whatsapp",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Smart ECG", "Senior / Parent Care"],
            preRegCodes: ["PKG_HEART_HEALTH", "FREE_ECG"],
            consultAddonCodes: ["TEST_VIT_B12"],
            targetStatus: "report_ready",
            arrivalVarianceMin: 6,
            vitals: {
              spo2: 97,
              weightKg: 76.0,
              heightCm: 171,
              bpSystolic: 146,
              bpDiastolic: 92,
              heartRateBpm: 78,
              temperatureF: 98.4,
              sugarMgDl: 138,
              sugarType: "fasting",
              nurseNotes: "Known hypertension & T2DM; took morning water only.",
            },
            consultSummary: "Recommended adding Vitamin B12 given long-term Metformin use. Single draw completed.",
            tubeId: "SS-TUBE-002",
            qxlOrderRef: "QXL-ORD-8802",
            inBatch1: true,
            uploadReport: true,
            reportViewed: false,
            paidMethod: "upi",
          },
          {
            phone: "9845100103",
            name: "Meenakshi Deshmukh",
            age: 52,
            gender: "female",
            email: "meenakshi.d@example.com",
            tower: "Tower A",
            flat: "A-705",
            slotIdx: 1,
            wantsConsult: true,
            fastingPlan: "fasting",
            source: "lobby_poster_qr",
            utmSource: "lobby_poster_qr",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Home Nursing", "Lab Home Pickup"],
            preRegCodes: ["PKG_ENERGY_VITALITY"],
            targetStatus: "samples_in_lab",
            arrivalVarianceMin: -8,
            vitals: {
              spo2: 98,
              weightKg: 64.2,
              heightCm: 160,
              bpSystolic: 126,
              bpDiastolic: 80,
              heartRateBpm: 76,
              temperatureF: 98.1,
              sugarMgDl: 108,
              sugarType: "fasting",
              nurseNotes: "Borderline fasting glucose noted.",
            },
            consultSummary: "Discussed fatigue & mild hair fall; Energy & Vitality panel covers iron, thyroid, D & B12.",
            tubeId: "SS-TUBE-003",
            qxlOrderRef: "QXL-ORD-8803",
            inBatch1: true,
            paidMethod: "upi",
          },
          {
            phone: "9845100104",
            name: "Siddharth Kulkarni",
            age: 41,
            gender: "male",
            tower: "Tower C",
            flat: "C-203",
            slotIdx: 1,
            wantsConsult: false,
            fastingPlan: "after_breakfast",
            source: "standee_qr",
            utmSource: "standee_qr",
            preRegCodes: ["TEST_HBA1C", "TEST_THYROID"],
            targetStatus: "samples_in_lab",
            arrivalVarianceMin: 10,
            vitals: {
              spo2: 99,
              weightKg: 79.4,
              heightCm: 175,
              bpSystolic: 132,
              bpDiastolic: 84,
              heartRateBpm: 74,
              temperatureF: 98.3,
              sugarMgDl: 152,
              sugarType: "random",
            },
            tubeId: "SS-TUBE-004",
            qxlOrderRef: "QXL-ORD-8804",
            inBatch1: true,
            paidMethod: "cash",
          },
          {
            phone: "9845100105",
            name: "Kavitha Subramanian",
            age: 47,
            gender: "female",
            email: "kavitha.sub@example.com",
            tower: "Tower C",
            flat: "C-1102",
            slotIdx: 2,
            wantsConsult: true,
            fastingPlan: "fasting",
            source: "rwa_whatsapp",
            utmSource: "rwa_whatsapp",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Lab Home Pickup"],
            preRegCodes: [],
            consultAddonCodes: ["PKG_DIABETES_CARE"],
            targetStatus: "blood_drawn",
            arrivalVarianceMin: -2,
            vitals: {
              spo2: 98,
              weightKg: 68.0,
              heightCm: 159,
              bpSystolic: 134,
              bpDiastolic: 86,
              heartRateBpm: 80,
              temperatureF: 98.5,
              sugarMgDl: 148,
              sugarType: "fasting",
              nurseNotes: "Elevated fasting capillary glucose.",
            },
            consultSummary: "Elevated fasting sugar (148 mg/dL). Added Diabetes Care panel so HbA1c, FBS & KFT run on same draw.",
            tubeId: "SS-TUBE-005",
            paidMethod: "upi",
          },
          {
            phone: "9845100106",
            name: "Nikhil Verma",
            age: 33,
            gender: "male",
            tower: "Tower D",
            flat: "D-506",
            slotIdx: null,
            isWalkIn: true,
            wantsConsult: false,
            fastingPlan: "after_breakfast",
            source: "canopy_walk_in",
            utmSource: "canopy_walk_in",
            preRegCodes: ["TEST_VIT_D"],
            targetStatus: "blood_drawn",
            vitals: {
              spo2: 99,
              weightKg: 74.5,
              heightCm: 178,
              bpSystolic: 116,
              bpDiastolic: 74,
              heartRateBpm: 68,
              temperatureF: 98.0,
              sugarMgDl: 112,
              sugarType: "random",
            },
            tubeId: "SS-TUBE-006",
            paidMethod: "upi",
          },
          {
            phone: "9845100107",
            name: "Deepa Malhotra",
            age: 58,
            gender: "female",
            email: "deepa.m@example.com",
            tower: "Tower B",
            flat: "B-301",
            slotIdx: 2,
            wantsConsult: true,
            fastingPlan: "after_breakfast",
            source: "rwa_whatsapp",
            utmSource: "rwa_whatsapp",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Senior / Parent Care", "Home Nursing"],
            preRegCodes: [],
            consultAddonCodes: ["TEST_HBA1C", "TEST_VIT_D"],
            targetStatus: "doctor_consulted",
            arrivalVarianceMin: 4,
            vitals: {
              spo2: 96,
              weightKg: 71.2,
              heightCm: 161,
              bpSystolic: 142,
              bpDiastolic: 88,
              heartRateBpm: 84,
              temperatureF: 98.4,
              sugarMgDl: 178,
              sugarType: "random",
            },
            consultSummary: "Advised non-fasting HbA1c & Vitamin D add-on today along with free CBC; follow-up BP log at home.",
          },
          {
            phone: "9845100108",
            name: "Prakash Gowda",
            age: 69,
            gender: "male",
            tower: "Tower E",
            flat: "E-104",
            slotIdx: 3,
            wantsConsult: true,
            fastingPlan: "after_breakfast",
            source: "neighbor_referral",
            utmSource: "neighbor_referral",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Smart ECG", "Senior / Parent Care"],
            preRegCodes: ["PKG_BASIC_HEALTH", "FREE_ECG"],
            targetStatus: "vitals_done",
            arrivalVarianceMin: -12,
            vitals: {
              spo2: 93,
              weightKg: 82.0,
              heightCm: 169,
              bpSystolic: 184,
              bpDiastolic: 112,
              heartRateBpm: 98,
              temperatureF: 98.6,
              sugarMgDl: 224,
              sugarType: "random",
              hasRedFlag: true,
              redFlagCodes: ["BP_CRISIS", "SPO2_BORDERLINE"],
              nurseNotes: "Seated 5 min recheck confirmed 184/112 mmHg — escalated immediately to camp doctor.",
            },
          },
          {
            phone: "9845100109",
            name: "Shruti Joshi",
            age: 35,
            gender: "female",
            email: "shruti.joshi@example.com",
            tower: "Tower A",
            flat: "A-1008",
            slotIdx: 5,
            wantsConsult: false,
            fastingPlan: "fasting",
            source: "pre_reg_link",
            utmSource: "rwa_whatsapp",
            targetStatus: "checked_in",
            earlyOverride: true,
            arrivalVarianceMin: -45,
            preRegCodes: ["TEST_LIPID"],
          },
          {
            phone: "9845100110",
            name: "Arjun Menon",
            age: 39,
            gender: "male",
            email: "arjun.menon@example.com",
            tower: "Tower D",
            flat: "D-802",
            slotIdx: 4,
            wantsConsult: true,
            fastingPlan: "fasting",
            source: "nivar_website",
            utmSource: "nivar_website",
            homeVisitWaitlist: true,
            homeVisitInterests: ["Home Nursing"],
            preRegCodes: ["PKG_COMPLETE_WELLNESS"],
            targetStatus: "confirmed",
          },
          {
            phone: "9845100111",
            name: "Neha Agarwal",
            age: 31,
            gender: "female",
            tower: "Tower F",
            flat: "F-605",
            slotIdx: 4,
            wantsConsult: false,
            fastingPlan: "after_breakfast",
            source: "lobby_poster_qr",
            utmSource: "lobby_poster_qr",
            preRegCodes: ["FREE_ECG"],
            targetStatus: "confirmed",
          },
          {
            phone: "9845100112",
            name: "Vivek Sharma",
            age: 44,
            gender: "male",
            tower: "Tower F",
            flat: "F-201",
            slotIdx: 3,
            wantsConsult: false,
            fastingPlan: "not_sure",
            source: "rwa_whatsapp",
            utmSource: "rwa_whatsapp",
            preRegCodes: ["TEST_URIC_ACID"],
            targetStatus: "no_show",
          },
        ];

        const batch1SampleIds: string[] = [];
        const createdRegMeta: Array<{
          id: string;
          bookingCode: string;
          resident: DemoCampResident;
        }> = [];

        for (const res of demoResidents) {
          const slot = res.slotIdx !== null ? slots[Math.min(res.slotIdx, slots.length - 1)] : null;
          const preIds = res.preRegCodes
            .map((code) => itemByCode.get(code)?.id)
            .filter((id): id is string => Boolean(id));

          const passCode = stableId(`camp-pass:${res.phone}`).replace(/-/g, "").slice(0, 6).toUpperCase();
          const tokenHash = crypto.createHash("sha256").update(`seed:${res.phone}:${passCode}`).digest("hex");

          const { data: rpcRes, error: rpcErr } = await sb.rpc("create_camp_registration", {
            p_camp_id: campId,
            p_slot_id: slot?.id ?? null,
            p_phone: res.phone,
            p_patient_name: res.name,
            p_patient_age: res.age,
            p_patient_gender: res.gender,
            p_email: res.email ?? null,
            p_tower_block: res.tower,
            p_flat_number: res.flat,
            p_is_walk_in: Boolean(res.isWalkIn),
            p_request_free_cbc: true,
            p_allow_paid_fallback: false,
            p_wants_pre_test_doctor_consult: res.wantsConsult,
            p_fasting_plan: res.fastingPlan,
            p_source: res.source,
            p_utm_source: res.utmSource ?? null,
            p_wants_home_visit_launch_notify: Boolean(res.homeVisitWaitlist),
            p_home_visit_interests: res.homeVisitInterests ?? [],
            p_catalog_item_ids: preIds,
            p_pass_code_short: passCode,
            p_verification_token_hash: tokenHash,
            p_booked_by_user_id: res.isWalkIn ? admin.id : null,
          });
          if (rpcErr) fail(`seed camp reg ${res.name}`, rpcErr);
          const created = rpcRes as { id: string; bookingCode: string; totalAmount: number };
          createdRegMeta.push({ id: created.id, bookingCode: created.bookingCode, resident: res });
          campSeedCount++;

          if (res.targetStatus === "no_show") {
            const { error: cancelErr } = await sb.rpc("cancel_camp_registration", {
              p_registration_id: created.id,
              p_actor_id: admin.id,
              p_actor_name: admin.name,
              p_reason: "Did not arrive during camp window",
              p_target_status: "no_show",
            });
            if (cancelErr) fail(`seed no_show ${res.name}`, cancelErr);
            continue;
          }

          if (res.targetStatus === "confirmed") continue;

          // Build realistic progressive timestamps & timeline
          const baseCheckin = new Date(now.getTime() - (160 - campSeedCount * 10) * MIN);
          const timeline: Array<{ status: string; at: string; by: string; note: string }> = [
            { status: "confirmed", at: iso(new Date(baseCheckin.getTime() - 18 * HOUR)), by: res.name, note: "Pre-registration confirmed" },
            {
              status: "checked_in",
              at: iso(baseCheckin),
              by: priya.name,
              note: res.earlyOverride ? "Checked in early at camp desk (queue clear)" : "Checked in at Nivar camp desk",
            },
          ];

          const patch: Record<string, unknown> = {
            status: "checked_in",
            actual_checkin_at: iso(baseCheckin),
            checked_in_by: priya.id,
            early_arrival_override: Boolean(res.earlyOverride),
            arrival_variance_min: res.arrivalVarianceMin ?? 0,
          };

          if (res.vitals) {
            const vitalsAt = new Date(baseCheckin.getTime() + 6 * MIN);
            const { error: vErr } = await sb.from("camp_vitals").insert({
              registration_id: created.id,
              camp_id: campId,
              spo2: res.vitals.spo2,
              weight_kg: res.vitals.weightKg,
              height_cm: res.vitals.heightCm ?? null,
              bp_systolic: res.vitals.bpSystolic,
              bp_diastolic: res.vitals.bpDiastolic,
              heart_rate_bpm: res.vitals.heartRateBpm,
              temperature_f: res.vitals.temperatureF,
              sugar_mg_dl: res.vitals.sugarMgDl,
              sugar_type: res.vitals.sugarType,
              has_red_flag: Boolean(res.vitals.hasRedFlag),
              red_flag_codes: res.vitals.redFlagCodes ?? [],
              nurse_notes: res.vitals.nurseNotes ?? "",
              recorded_by: priya.id,
              recorded_at: iso(vitalsAt),
            });
            if (vErr) fail(`seed camp_vitals ${res.name}`, vErr);
            timeline.push({ status: "vitals_done", at: iso(vitalsAt), by: priya.name, note: "Free vitals recorded" });
            patch.vitals_recorded_at = iso(vitalsAt);
            patch.status = "vitals_done";
          }

          if (res.consultSummary) {
            const consultAt = new Date(baseCheckin.getTime() + 14 * MIN);
            const recIds = (res.consultAddonCodes ?? [])
              .map((code) => itemByCode.get(code)?.id)
              .filter((id): id is string => Boolean(id));
            const { error: cErr } = await sb.from("camp_consultations").insert({
              registration_id: created.id,
              camp_id: campId,
              doctor_id: ananya.id,
              doctor_name_snapshot: ananya.name,
              consult_timing: "pre_test",
              chief_complaints: "Preventive screening review",
              clinical_summary: res.consultSummary,
              fasting_guidance_note: res.fastingPlan === "fasting" ? "Confirmed 10+ hrs overnight fast." : "Non-fasting biomarkers selected.",
              recommended_catalog_item_ids: recIds,
              follow_up_recommended: Boolean(res.vitals && res.vitals.bpSystolic >= 140),
              consulted_at: iso(consultAt),
            });
            if (cErr) fail(`seed camp_consultations ${res.name}`, cErr);
            if (recIds.length > 0) {
              const { error: addErr } = await sb.rpc("add_camp_registration_items", {
                p_registration_id: created.id,
                p_catalog_item_ids: recIds,
                p_added_via: "doctor_consult",
                p_actor_id: ananya.id,
              });
              if (addErr) fail(`seed consult addons ${res.name}`, addErr);
            }
            timeline.push({ status: "doctor_consulted", at: iso(consultAt), by: ananya.name, note: "Pre-test doctor consultation completed" });
            patch.consult_completed_at = iso(consultAt);
            patch.status = "doctor_consulted";
          }

          // Re-fetch updated total if consult addons were added
          const { data: latestTotals } = await sb
            .from("camp_registrations")
            .select("total_amount")
            .eq("id", created.id)
            .single();
          const finalTotal = (latestTotals as { total_amount: number }).total_amount;

          if (res.paidMethod && finalTotal > 0) {
            const paidIso = iso(new Date(baseCheckin.getTime() + 18 * MIN));
            const verifiedInBank = res.targetStatus === "completed" || res.targetStatus === "report_ready";
            const utr = res.paidMethod === "upi" ? `4340${String(10000000 + campSeedCount * 1379).slice(0, 8)}` : null;
            patch.paid_amount = finalTotal;
            patch.payment_status = "paid";
            patch.payment_method = res.paidMethod;
            patch.payment_reference = utr;
            patch.bank_reference_utr = utr;
            patch.payment_payer_name = res.name;
            patch.bank_received_verified = verifiedInBank;
            patch.bank_verified_at = verifiedInBank ? paidIso : null;
            patch.bank_verified_by = verifiedInBank ? admin.id : null;
            patch.paid_at = paidIso;
            patch.payment_collected_by = admin.id;
          }

          if (res.tubeId) {
            const drawnAt = new Date(baseCheckin.getTime() + 22 * MIN);
            const { data: sampleRow, error: sErr } = await sb
              .from("camp_lab_samples")
              .insert({
                registration_id: created.id,
                camp_id: campId,
                tube_id: res.tubeId,
                tube_types: ["EDTA", "SST"],
                qxl_order_ref: res.qxlOrderRef ?? null,
                qxl_test_codes: [
                  "QXL-CBC",
                  ...res.preRegCodes.filter((c) => c !== "FREE_ECG" && c !== "FREE_VITALS").map((c) => `QXL-${c}`),
                ],
                sample_status: "drawn",
                drawn_at: iso(drawnAt),
                drawn_by: kavya.id,
              })
              .select("id")
              .single();
            if (sErr) fail(`seed camp_lab_samples ${res.name}`, sErr);
            if (res.inBatch1 && sampleRow?.id) batch1SampleIds.push(sampleRow.id as string);

            timeline.push({
              status: "blood_drawn",
              at: iso(drawnAt),
              by: kavya.name,
              note: "Blood sample collected successfully. Report will be delivered in 12–24 hours.",
            });
            patch.blood_drawn_at = iso(drawnAt);
            patch.status = "blood_drawn";
            patch.blood_drawn_by = kavya.id;
          }

          patch.timeline = timeline;
          const { error: uErr } = await sb.from("camp_registrations").update(patch).eq("id", created.id);
          if (uErr) fail(`seed update camp_reg ${res.name}`, uErr);
        }

        // Dispatch Batch 1 (QXL-SS-B01) atomically via RPC
        if (batch1SampleIds.length > 0) {
          const { error: bErr } = await sb.rpc("dispatch_camp_lab_batch", {
            p_camp_id: campId,
            p_sample_ids: batch1SampleIds,
            p_pickup_window_label: "09:00 AM Pickup (Batch 1)",
            p_courier_name: "Manjunath R.",
            p_courier_phone: "9880112233",
            p_partner_manifest_ref: "QXL-MAN-2026-001",
            p_actor_id: admin.id,
            p_actor_name: admin.name,
          });
          if (bErr) fail("seed dispatch_camp_lab_batch", bErr);
        }

        // Upload valid sanitized PDF reports for `report_ready` & `completed` residents
        for (const item of createdRegMeta) {
          if (!item.resident.uploadReport) continue;
          const pdfBytes = makeSamplePdf(item.bookingCode, item.resident.name);
          const sha256 = crypto.createHash("sha256").update(pdfBytes).digest("hex");
          const filename = `Nivar-Health-Report-${item.bookingCode}.pdf`;
          const uploadedAt = new Date(now.getTime() - 25 * MIN);

          const { data: fo, error: foErr } = await sb
            .from("file_objects")
            .insert({
              bucket: "camp_reports",
              filename,
              mime_type: "application/pdf",
              size_bytes: pdfBytes.length,
              sha256,
              content_base64: pdfBytes.toString("base64"),
              uploaded_by: admin.id,
              owner_camp_registration_id: item.id,
              expires_at: null,
            })
            .select("id")
            .single();
          if (foErr) fail(`seed report file_object ${item.bookingCode}`, foErr);

          const viewedAt = item.resident.reportViewed ? new Date(now.getTime() - 10 * MIN) : null;
          const { error: repErr } = await sb.from("camp_reports").insert({
            registration_id: item.id,
            camp_id: campId,
            version: 1,
            is_latest: true,
            storage_provider: "file_objects",
            storage_bucket: "camp-reports",
            file_object_id: (fo as { id: string }).id,
            display_filename: filename,
            mime_type: "application/pdf",
            size_bytes: pdfBytes.length,
            sha256,
            doctor_review_status: item.resident.reportViewed ? "reviewed" : "pending",
            uploaded_by: admin.id,
            uploaded_at: iso(uploadedAt),
            first_viewed_at: viewedAt ? iso(viewedAt) : null,
            last_viewed_at: viewedAt ? iso(viewedAt) : null,
            view_count: item.resident.reportViewed ? 2 : 0,
          });
          if (repErr) fail(`seed camp_reports ${item.bookingCode}`, repErr);

          await sb
            .from("camp_lab_samples")
            .update({ sample_status: "report_uploaded", report_uploaded_at: iso(uploadedAt) })
            .eq("registration_id", item.id);

          const { data: curReg } = await sb.from("camp_registrations").select("timeline").eq("id", item.id).single();
          const tl = (Array.isArray((curReg as { timeline?: unknown[] })?.timeline)
            ? (curReg as { timeline: unknown[] }).timeline
            : []) as Array<Record<string, unknown>>;
          tl.push({
            status: "report_ready",
            at: iso(uploadedAt),
            by: "Nivar Care Team",
            note: "Your diagnostic report is ready to view and download securely.",
          });
          if (item.resident.targetStatus === "completed") {
            tl.push({
              status: "completed",
              at: iso(viewedAt ?? uploadedAt),
              by: "Nivar Care Team",
              note: "Camp visit and report delivery completed.",
            });
          }

          await sb
            .from("camp_registrations")
            .update({
              status: item.resident.targetStatus,
              report_uploaded_at: iso(uploadedAt),
              report_viewed_at: viewedAt ? iso(viewedAt) : null,
              timeline: tl,
            })
            .eq("id", item.id);
        }

        // Seed realistic 2-way WhatsApp Business Inbox threads (including unread inbound questions!)
        const firstReg = createdRegMeta[0];
        const secondReg = createdRegMeta[1];
        const ninthReg = createdRegMeta[8];
        const waSeedRows = [
          {
            direction: "outbound",
            wa_message_id: "mock_camp_seed_01",
            phone: firstReg.resident.phone,
            camp_id: campId,
            camp_registration_id: firstReg.id,
            message_type: "template",
            template_name: "nivar_camp_report_ready",
            body_preview: `Your Nivar Health report (${firstReg.bookingCode}) is ready to view securely.`,
            body_text: `Hi Ananya! Your Salarpuria Sanctity Health Camp report (${firstReg.bookingCode}) is ready. Open securely in your Nivar Health account.`,
            provider: "console",
            status: "read",
            created_at: iso(new Date(now.getTime() - 24 * MIN)),
          },
          {
            direction: "inbound",
            wa_message_id: "mock_camp_seed_02",
            phone: firstReg.resident.phone,
            camp_id: campId,
            camp_registration_id: firstReg.id,
            message_type: "text",
            body_preview: "Thank you! Got the report right away. Very smooth setup at the clubhouse!",
            body_text: "Thank you! Got the report right away. Very smooth setup at the clubhouse!",
            provider: "console",
            status: "received",
            read_by_admin_at: iso(new Date(now.getTime() - 18 * MIN)),
            created_at: iso(new Date(now.getTime() - 20 * MIN)),
          },
          {
            direction: "outbound",
            wa_message_id: "mock_camp_seed_03",
            phone: secondReg.resident.phone,
            camp_id: campId,
            camp_registration_id: secondReg.id,
            message_type: "template",
            template_name: "nivar_camp_report_ready",
            body_preview: `Your Nivar Health report (${secondReg.bookingCode}) is ready.`,
            body_text: `Hi Rajeshwar! Your diagnostic report for ${secondReg.bookingCode} is ready. Open your secure link in Nivar Health.`,
            provider: "console",
            status: "delivered",
            created_at: iso(new Date(now.getTime() - 22 * MIN)),
          },
          {
            direction: "inbound",
            wa_message_id: "mock_camp_seed_04",
            phone: secondReg.resident.phone,
            camp_id: campId,
            camp_registration_id: secondReg.id,
            message_type: "text",
            body_preview: "Hi, can Dr. Ananya review my HbA1c reading this evening?",
            body_text: "Hi, can Dr. Ananya review my HbA1c reading this evening? My son also wants to book a home check-up next week.",
            provider: "console",
            status: "received",
            read_by_admin_at: null,
            created_at: iso(new Date(now.getTime() - 9 * MIN)),
          },
          {
            direction: "outbound",
            wa_message_id: "mock_camp_seed_05",
            phone: ninthReg.resident.phone,
            camp_id: campId,
            camp_registration_id: ninthReg.id,
            message_type: "template",
            template_name: "nivar_camp_registered",
            body_preview: `Slot confirmed for Salarpuria Sanctity Health Camp (${ninthReg.bookingCode}).`,
            body_text: `Hi Shruti! Your Salarpuria Sanctity Health Camp pass (${ninthReg.bookingCode}) is confirmed. Show your QR pass at the Clubhouse Courtyard desk.`,
            provider: "console",
            status: "read",
            created_at: iso(new Date(now.getTime() - 3 * HOUR)),
          },
          {
            direction: "inbound",
            wa_message_id: "mock_camp_seed_06",
            phone: ninthReg.resident.phone,
            camp_id: campId,
            camp_registration_id: ninthReg.id,
            message_type: "text",
            body_preview: "I am fasting since 9pm — can I come 30 mins before my slot?",
            body_text: "I am fasting since 9pm — can I come 30 mins before my slot?",
            provider: "console",
            status: "received",
            read_by_admin_at: null,
            created_at: iso(new Date(now.getTime() - 4 * MIN)),
          },
        ];

        const { error: waErr } = await sb.from("whatsapp_messages").upsert(waSeedRows, { onConflict: "wa_message_id" });
        if (waErr) fail("seed camp whatsapp_messages", waErr);
      }
    }
  }

  // ---------- summary ----------
  const byStatus: Partial<Record<BookingStatus, number>> = {};
  for (const b of bookings) byStatus[b.status] = (byStatus[b.status] ?? 0) + 1;
  log("");
  log(`Seeded ${url}`);
  log(`  ${FALLBACK_SERVICE_ZONES.length} zones, ${SERVICES.length} services, ${packages.length} packages, ${bookings.length} bookings (${Object.entries(byStatus).map(([s, n]) => `${s}: ${n}`).join(", ")}), ${LEADS.length} leads${campSeedCount ? `, ${campSeedCount} Salarpuria Sanctity camp registrations` : ""}`);
  log("");
  log("Demo credentials");
  log(`  Customer  Rahul Mehta   phone ${RAHUL.phone}   OTP ${DEMO_OTP}   (no active booking)`);
  log(`  Admin     ${ADMIN.email}   password ${DEMO_PASSWORD}`);
  for (const d of DOCTORS) log(`  Doctor    ${d.email.padEnd(22)} password ${DEMO_PASSWORD}   ${d.name}, ${d.qualifications} (${d.registrationNo})`);
  for (const n of NURSES) log(`  Nurse     ${n.email.padEnd(22)} password ${DEMO_PASSWORD}   ${n.name}, hub ${n.baseLocation?.label.replace("Nivar Hub, ", "")}`);
  log("");
  log(`  Today (${today}): Priya + Dr. Ananya have visits at ${priyaSlots.join(" and ")}; ${bookings.filter((b) => b.status === "confirmed").length} bookings need assignment.`);
  return { bookings: bookings.length, byStatus, today };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runSeed().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
