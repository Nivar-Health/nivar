"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  Bell,
  CircleCheck,
  House,
  LoaderCircle,
  LogOut,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { mobileOtpEnabled } from "@/lib/features";
import { formatDateLong, formatPhone } from "@/lib/format";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import type { Address, Gender, User } from "@/lib/types";
import { cn } from "@/lib/utils";
import { todayIST } from "@/server/time";
import {
  AddressForm,
  fieldErrorClass,
  fieldLabelClass,
  inputClass,
  saveEditedAddress,
  saveNewAddress,
} from "./address-form";
import { SHEET_BACKDROP, SHEET_POPUP, useBackToClose } from "./checkout-dialog";
import { GENDER_LABEL, HelpCard, PersonAvatar, SectionTitle, Surface, ageFromDob } from "./shared";

/** Round icon buttons a thumb can hit (44px). */
const iconButton = "size-11 shrink-0 rounded-full";

const addressAction =
  "flex min-h-11 items-center justify-center gap-2 text-sm font-semibold text-foreground-2 transition-colors outline-none hover:bg-muted/50 hover:text-foreground focus-visible:bg-muted focus-ring focus-visible:-outline-offset-2";

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4 shrink-0", className)}>
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4.01 3.1c.95-2.85 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

export function ProfileView() {
  const { user, setUser, linkGoogleAccount, logout } = useAuth();
  const router = useRouter();
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  /** The address form that is open: a new address, or the id of the saved one being corrected. */
  const [addressForm, setAddressForm] = useState<"new" | string | null>(null);
  const [toDelete, setToDelete] = useState<Address | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  useBackToClose(Boolean(toDelete), () => {
    if (deleting) return false;
    setToDelete(null);
  });

  if (!user) return null;
  const addresses = user.addresses ?? [];

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingName) return;
    if (!name.trim()) {
      setNameError("Enter your name.");
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      const { user: next } = await api.patch<{ user: User }>("/me", { name: name.trim() });
      setUser(next);
      setEditingName(false);
      toast.success("Name updated");
    } catch (err) {
      // Shown under the field, with what was typed still in it.
      setNameError(`Couldn't update your name. ${errorMessage(err)}`);
    } finally {
      setSavingName(false);
    }
  };

  const deleteAddress = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const { user: next } = await api.patch<{ user: User }>("/me", {
        addresses: addresses.filter((a) => a.id !== toDelete.id),
      });
      setUser(next);
      setToDelete(null);
      toast("Address removed");
    } catch (err) {
      setDeleteError(`Couldn't remove the address. ${errorMessage(err)}`);
    } finally {
      setDeleting(false);
    }
  };

  const signOut = () => {
    logout();
    router.replace("/login");
  };

  return (
    <div className="space-y-7">
      <h1 className="font-display text-xl leading-tight font-semibold md:text-2xl">Profile</h1>

      {/* The one filled block on this screen: who is signed in. It turns back into a plain card to edit. */}
      <Surface className={cn("rounded-3xl p-4 sm:p-5", !editingName && "border-transparent bg-primary text-primary-foreground [--ring:#fff]")}>
        {editingName ? (
          <form method="post" onSubmit={saveName} className="space-y-3" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="profile-name" className={fieldLabelClass}>
                Your name
              </label>
              <Input
                id="profile-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError(null);
                }}
                autoFocus
                maxLength={80}
                autoComplete="name"
                autoCapitalize="words"
                enterKeyHint="done"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? "profile-name-error" : undefined}
                className={inputClass}
              />
              {nameError && (
                <p id="profile-name-error" role="alert" className={fieldErrorClass}>
                  {nameError}
                </p>
              )}
            </div>
            {/* Phones: Save first and full width, Cancel below it. Wider: side by side. */}
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingName(false)}
                className="h-11 w-full rounded-full text-small sm:w-auto sm:flex-1"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingName}
                aria-busy={savingName}
                className="h-11 w-full rounded-full text-small font-semibold sm:w-auto sm:flex-1"
              >
                {savingName && <LoaderCircle className="animate-spin" aria-hidden />} Save
              </Button>
            </div>
          </form>
        ) : (
          // Wraps only with large text, where the name and number need the card's full width.
          <div className="flex flex-wrap items-center gap-4">
            <PersonAvatar name={user.name || "?"} tone="outline" size="lg" className="border-0 ring-0" />
            <div className="min-w-0 flex-1 basis-36">
              <p className="truncate text-base font-semibold">{user.name || "Add your name"}</p>
              {user.phone ? (
                <>
                  <p className="mt-0.5 flex items-center gap-1.5 text-small text-primary-foreground/85">
                    <Phone className="size-4 shrink-0 text-primary-foreground/60" aria-hidden />
                    <span className="tabular whitespace-nowrap">{formatPhone(user.phone)}</span>
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-primary-foreground/70">
                    <CircleCheck className="size-4 shrink-0 text-trace" aria-hidden />
                    Mobile linked for visit updates
                  </p>
                </>
              ) : (
                <p className="mt-0.5 flex items-center gap-1.5 text-small text-primary-foreground/85">
                  <Mail className="size-4 shrink-0 text-primary-foreground/60" aria-hidden />
                  <span className="truncate">{user.email || "Google account"}</span>
                </p>
              )}
            </div>
            <Button
              variant="outline"
              aria-label="Edit name"
              onClick={() => {
                setName(user.name);
                setNameError(null);
                setEditingName(true);
              }}
              className={cn(iconButton, "border-transparent bg-white/15 text-primary-foreground hover:bg-white/25 hover:text-primary-foreground")}
            >
              <Pencil aria-hidden />
            </Button>
          </div>
        )}
      </Surface>

      <ConnectedSignInCard user={user} onSaved={setUser} onLinkGoogle={linkGoogleAccount} />

      <DetailsCard user={user} onSaved={setUser} />

      <CommsPrivacyPreferencesCard user={user} onSaved={setUser} />

      <section aria-labelledby="profile-addresses">
        <SectionTitle id="profile-addresses">Saved addresses</SectionTitle>
        <div className="space-y-2.5">
          {addresses.map((a) =>
            addressForm === a.id ? (
              <Surface key={a.id} className="p-4 sm:p-5">
                <p className="mb-4 text-small font-semibold">Edit this address</p>
                <AddressForm
                  initial={a}
                  onCancel={() => setAddressForm(null)}
                  onSave={async (draft) => {
                    setUser(await saveEditedAddress(user, a.id, draft));
                    setAddressForm(null);
                    toast.success("Address saved");
                  }}
                />
              </Surface>
            ) : (
              <Surface key={a.id} className="overflow-hidden">
                <div className="flex flex-wrap items-start gap-3.5 p-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
                    <House className="size-[18px]" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1 basis-36 text-small break-words">
                    <p className="font-semibold">{a.label || "Home"}</p>
                    <p className="mt-0.5 text-foreground-2">{a.line1}</p>
                    <p className="text-foreground-2">{[a.area, a.city, a.pincode].filter(Boolean).join(", ")}</p>
                  </div>
                </div>
                {/* Named buttons on a row of their own: the address keeps the card's full width. */}
                <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
                  <button
                    type="button"
                    aria-label={`Edit ${a.label || "Home"} address`}
                    onClick={() => setAddressForm(a.id)}
                    className={addressAction}
                  >
                    <Pencil className="size-4 shrink-0" aria-hidden /> Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${a.label || "Home"} address`}
                    onClick={() => {
                      setDeleteError(null);
                      setToDelete(a);
                    }}
                    className={addressAction}
                  >
                    <Trash2 className="size-4 shrink-0" aria-hidden /> Remove
                  </button>
                </div>
              </Surface>
            ),
          )}
          {addressForm === "new" ? (
            <Surface className="p-4 sm:p-5">
              <p className="mb-4 text-small font-semibold">Add a new address</p>
              <AddressForm
                onCancel={() => setAddressForm(null)}
                onSave={async (draft) => {
                  setUser(await saveNewAddress(user, draft));
                  setAddressForm(null);
                  toast.success("Address saved");
                }}
              />
            </Surface>
          ) : (
            <button
              type="button"
              onClick={() => setAddressForm("new")}
              className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-input p-4 text-left text-small font-semibold text-foreground transition-colors outline-none hover:bg-muted focus-ring"
            >
              <span className="grid size-10 place-items-center rounded-xl border border-border bg-card text-primary">
                <Plus className="size-[18px]" aria-hidden />
              </span>
              Add new address
            </button>
          )}
        </div>
      </section>

      {/* scroll-mt: the account menu links here, and the sticky header must not cover the title. */}
      <section id="help" aria-labelledby="profile-help" className="scroll-mt-20 md:scroll-mt-24">
        <SectionTitle id="profile-help">Help</SectionTitle>
        <HelpCard />
      </section>

      <Button
        variant="outline"
        onClick={signOut}
        className="h-11 w-full rounded-full border-border bg-card text-small font-semibold"
      >
        <LogOut aria-hidden /> Sign out
      </Button>

      {/* The same sheet as cancelling a visit: from the bottom on phones, opening on "Keep address". */}
      <DialogPrimitive.Root
        open={Boolean(toDelete)}
        onOpenChange={(o) => !o && !deleting && setToDelete(null)}
        disablePointerDismissal={deleting}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className={SHEET_BACKDROP} />
          <DialogPrimitive.Popup className={SHEET_POPUP} initialFocus={keepRef}>
            <div className="overflow-y-auto px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pt-6">
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
              <DialogPrimitive.Title className="text-base leading-snug font-semibold">Remove this address?</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1.5 text-small text-foreground-2">
                {toDelete?.label || "Home"}: {toDelete?.line1}. Past bookings keep their address.
              </DialogPrimitive.Description>
              {deleteError && (
                <p role="alert" className={cn("mt-4", fieldErrorClass)}>
                  {deleteError}
                </p>
              )}
              <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                <Button
                  variant="destructive"
                  onClick={deleteAddress}
                  disabled={deleting}
                  aria-busy={deleting}
                  className="h-11 w-full rounded-full text-small font-semibold sm:order-2"
                >
                  {deleting && <LoaderCircle className="animate-spin" aria-hidden />} Remove
                </Button>
                <Button
                  ref={keepRef}
                  variant="outline"
                  onClick={() => setToDelete(null)}
                  disabled={deleting}
                  className="h-11 w-full rounded-full text-small font-semibold sm:order-1"
                >
                  Keep address
                </Button>
              </div>
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}

/** Connected Sign-In card: verified mobile status + Google link (`linkGoogleAccount`) + optional receipt email. */
function ConnectedSignInCard({
  user,
  onSaved,
  onLinkGoogle,
}: {
  user: User;
  onSaved: (user: User) => void;
  onLinkGoogle: (nextPath?: string) => Promise<void>;
}) {
  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [addingPhone, setAddingPhone] = useState(false);
  const [phoneInput, setPhoneInput] = useState("");
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const [editingEmail, setEditingEmail] = useState(false);
  const [emailInput, setEmailInput] = useState(user.email ?? "");
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  const handleLinkGoogle = async () => {
    if (linkingGoogle) return;
    setLinkingGoogle(true);
    try {
      await onLinkGoogle("/app/profile");
    } catch (err) {
      setLinkingGoogle(false);
      toast.error("Couldn't connect Google", {
        description: err instanceof ApiError ? err.message : "Try again in a moment.",
      });
    }
  };

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPhone) return;
    const check = checkPhone(phoneInput);
    if (!check.ok) {
      setPhoneError(check.message);
      return;
    }
    setSavingPhone(true);
    setPhoneError(null);
    try {
      await api.post<{ available: boolean }>("/auth/phone/check", { phone: check.phone });
      const { user: updated } = await api.patch<{ user: User }>("/me", { phone: check.phone });
      onSaved(updated);
      setAddingPhone(false);
      setPhoneInput("");
      toast.success("Mobile number added");
    } catch (err) {
      setPhoneError(errorMessage(err, "Couldn't add mobile number."));
    } finally {
      setSavingPhone(false);
    }
  };

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingEmail) return;
    const trimmed = emailInput.trim();
    setSavingEmail(true);
    setEmailError(null);
    try {
      const { user: updated } = await api.patch<{ user: User }>("/me", { email: trimmed || null });
      onSaved(updated);
      setEditingEmail(false);
      toast.success(trimmed ? "Email saved for receipts & report links" : "Email removed");
    } catch (err) {
      setEmailError(errorMessage(err, "Enter a valid email address."));
    } finally {
      setSavingEmail(false);
    }
  };

  return (
    <section aria-labelledby="profile-signin">
      <SectionTitle id="profile-signin">Connected sign-in</SectionTitle>
      <Surface className="divide-y divide-border overflow-hidden">
        {/* Verified Mobile row */}
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
                <Phone className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-small font-semibold text-foreground">
                  {mobileOtpEnabled ? "Mobile OTP" : "Mobile number"}
                </p>
                <p className="text-sm text-foreground-2">
                  {user.phone ? (
                    <span className="tabular">{formatPhone(user.phone)}</span>
                  ) : (
                    "Add a 10-digit Indian mobile for camp passes, nurse arrival & reports"
                  )}
                </p>
              </div>
            </div>

            {user.phone ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-success/35 bg-success-bg px-3 py-1 text-xs font-semibold text-success">
                <CircleCheck className="size-3.5" aria-hidden />
                {user.phoneVerifiedAt ? "Verified" : "Linked"}
              </span>
            ) : (
              !addingPhone && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setAddingPhone(true);
                    setPhoneError(null);
                  }}
                  className="h-9 rounded-full px-3.5 text-xs font-semibold"
                >
                  Add mobile
                </Button>
              )
            )}
          </div>

          {addingPhone && !user.phone && (
            <form method="post" onSubmit={handleSavePhone} className="mt-3.5 space-y-2.5" noValidate>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="flex h-11 flex-1 items-center overflow-hidden rounded-xl border border-input bg-card focus-within:border-ring">
                  <span className="flex h-full items-center border-r border-input bg-muted/60 px-3 text-sm font-medium text-foreground/80">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    placeholder="10-digit mobile number"
                    value={groupDigits(phoneInput)}
                    onChange={(e) => {
                      setPhoneInput(phoneDigits(e.target.value));
                      setPhoneError(null);
                    }}
                    className="tabular h-full min-w-0 flex-1 bg-transparent px-3 text-sm outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={savingPhone} className="h-11 rounded-full px-4 text-xs font-semibold">
                    {savingPhone && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />} Save
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingPhone}
                    onClick={() => setAddingPhone(false)}
                    className="h-11 rounded-full px-4 text-xs"
                  >
                    Cancel
                  </Button>
                </div>
              </div>
              {phoneError && (
                <p role="alert" className={fieldErrorClass}>
                  {phoneError}
                </p>
              )}
            </form>
          )}
        </div>

        {/* Google Sign-In link row */}
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card">
                <GoogleMark />
              </span>
              <div className="min-w-0">
                <p className="text-small font-semibold text-foreground">Google account</p>
                <p className="truncate text-sm text-foreground-2">
                  {user.email ? user.email : "Sign in without an OTP"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {user.email ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-aqua/65 px-3 py-1 text-xs font-semibold text-primary">
                  <CircleCheck className="size-3.5" aria-hidden />
                  Connected
                </span>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={linkingGoogle}
                onClick={() => void handleLinkGoogle()}
                className="h-9 rounded-full px-3.5 text-xs font-semibold"
              >
                {linkingGoogle ? (
                  <>
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Connecting…
                  </>
                ) : user.email ? (
                  "Link Google"
                ) : (
                  "Connect Google"
                )}
              </Button>
            </div>
          </div>

          {/* Optional email for receipts & zero-PHI report alerts */}
          <div className="mt-3 border-t border-border/60 pt-3">
            {editingEmail ? (
              <form method="post" onSubmit={handleSaveEmail} className="space-y-2.5" noValidate>
                <label htmlFor="profile-email" className={fieldLabelClass}>
                  Email for receipts &amp; report notifications
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="profile-email"
                    type="email"
                    autoComplete="email"
                    placeholder="Email address"
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      setEmailError(null);
                    }}
                    className="h-11 rounded-xl bg-card text-sm"
                  />
                  <div className="flex gap-2">
                    <Button type="submit" disabled={savingEmail} className="h-11 rounded-full px-4 text-xs font-semibold">
                      {savingEmail && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />} Save
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={savingEmail}
                      onClick={() => {
                        setEditingEmail(false);
                        setEmailInput(user.email ?? "");
                        setEmailError(null);
                      }}
                      className="h-11 rounded-full px-4 text-xs"
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
                {emailError && (
                  <p role="alert" className={fieldErrorClass}>
                    {emailError}
                  </p>
                )}
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="size-3.5" aria-hidden />
                  {user.email ? `Receipts & alerts sent to ${user.email}` : "Add an email for receipts"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput(user.email ?? "");
                    setEmailError(null);
                    setEditingEmail(true);
                  }}
                  className="font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
                >
                  {user.email ? "Change email" : "Add email"}
                </button>
              </div>
            )}
          </div>
        </div>
      </Surface>
    </section>
  );
}

/** DPDP Act 2023 §6 Communication & Privacy Preferences card with 1-click withdrawal symmetry. */
function CommsPrivacyPreferencesCard({ user, onSaved }: { user: User; onSaved: (user: User) => void }) {
  const [busyKey, setBusyKey] = useState<"emailClinicalReminders" | "whatsappOptIn" | "marketingOptIn" | null>(null);

  const emailReminders = user.emailClinicalReminders !== false;
  const whatsappUpdates = user.whatsappOptIn !== false;
  const marketingGuides = Boolean(user.marketingOptIn);

  const updatePref = async (
    key: "emailClinicalReminders" | "whatsappOptIn" | "marketingOptIn",
    nextVal: boolean,
    label: string,
  ) => {
    if (busyKey) return;
    setBusyKey(key);
    const optimistic: User = { ...user, [key]: nextVal };
    onSaved(optimistic);
    try {
      const { user: updated } = await api.patch<{ user: User }>("/me", { [key]: nextVal });
      onSaved(updated);
      toast.success(`${label} ${nextVal ? "enabled" : "turned off"}`);
    } catch (err) {
      onSaved(user);
      toast.error("Couldn't save preference", { description: errorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section id="privacy-preferences" aria-labelledby="profile-comms-privacy" className="scroll-mt-20">
      <SectionTitle id="profile-comms-privacy">Communication &amp; privacy preferences</SectionTitle>
      <Surface className="divide-y divide-border overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
              <Bell className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <label htmlFor="pref-email-clinical" className="block cursor-pointer text-small font-semibold text-foreground">
                Clinical email reminders
              </label>
              <p className="mt-0.5 text-sm text-foreground-2">
                Follow-up and check-up reminders. No medical values in emails.
              </p>
            </div>
          </div>
          <Switch
            id="pref-email-clinical"
            checked={emailReminders}
            disabled={busyKey === "emailClinicalReminders"}
            onCheckedChange={(v) => void updatePref("emailClinicalReminders", v, "Clinical email reminders")}
          />
        </div>

        <div className="flex items-start justify-between gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
              <MessageSquare className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <label htmlFor="pref-whatsapp" className="block cursor-pointer text-small font-semibold text-foreground">
                WhatsApp visit updates
              </label>
              <p className="mt-0.5 text-sm text-foreground-2">
                Nurse arrival, gate pass and report links.
              </p>
            </div>
          </div>
          <Switch
            id="pref-whatsapp"
            checked={whatsappUpdates}
            disabled={busyKey === "whatsappOptIn"}
            onCheckedChange={(v) => void updatePref("whatsappOptIn", v, "WhatsApp visit updates")}
          />
        </div>

        <div className="flex items-start justify-between gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
              <Sparkles className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <label htmlFor="pref-marketing" className="block cursor-pointer text-small font-semibold text-foreground">
                Health guides &amp; wellness updates{" "}
                <span className="font-normal text-muted-foreground">(Optional)</span>
              </label>
              <p className="mt-0.5 text-sm text-foreground-2">
                Occasional health tips and care guides.
              </p>
            </div>
          </div>
          <Switch
            id="pref-marketing"
            checked={marketingGuides}
            disabled={busyKey === "marketingOptIn"}
            onCheckedChange={(v) => void updatePref("marketingOptIn", v, "Health guides & wellness updates")}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/35 px-4 py-3 text-xs text-muted-foreground sm:px-5">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
            DPDP Act 2023 compliant
            {user.termsVersion ? ` · Accepted v${user.termsVersion}` : ""}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline underline-offset-2"
            >
              Terms
            </Link>
            <Link
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline underline-offset-2"
            >
              Privacy Policy
            </Link>
            <a
              href="mailto:privacy@nivarhealth.com"
              className="font-medium text-foreground-2 underline underline-offset-2 hover:text-foreground"
            >
              Data requests
            </a>
          </div>
        </div>
      </Surface>
    </section>
  );
}

const GENDERS = Object.keys(GENDER_LABEL) as Gender[];

/**
 * Date of birth and gender: the booking form fills them in for "Myself", so they are asked once
 * here rather than on every booking. Both are optional.
 */
function DetailsCard({ user, onSaved }: { user: User; onSaved: (user: User) => void }) {
  const [editing, setEditing] = useState(false);
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState<Gender | "">("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedDob = user.dob?.slice(0, 10) ?? "";
  const age = ageFromDob(savedDob);

  const startEditing = () => {
    setDob(savedDob);
    setGender(user.gender ?? "");
    setError(null);
    setEditing(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (dob && (dob > todayIST() || ageFromDob(dob) === null)) {
      setError("Check the date of birth. It cannot be in the future or more than 120 years ago.");
      document.getElementById("profile-dob")?.focus();
      return;
    }
    const body: { dob?: string | null; gender?: Gender } = {};
    if (dob !== savedDob) body.dob = dob || null;
    if (gender && gender !== user.gender) body.gender = gender;
    if (Object.keys(body).length === 0) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { user: next } = await api.patch<{ user: User }>("/me", body);
      onSaved(next);
      setEditing(false);
      toast.success("Details saved");
    } catch (err) {
      // Shown in the form, with what was chosen still in it.
      setError(`Couldn't save your details. ${errorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="profile-details">
      <SectionTitle id="profile-details">Your details</SectionTitle>
      <Surface className="p-4 sm:p-5">
        {editing ? (
          <form method="post" onSubmit={save} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="profile-dob" className={fieldLabelClass}>
                Date of birth
              </label>
              <Input
                id="profile-dob"
                type="date"
                value={dob}
                min="1900-01-01"
                max={todayIST()}
                autoComplete="bday"
                onChange={(e) => {
                  setDob(e.target.value);
                  setError(null);
                }}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "profile-details-error" : undefined}
                className={inputClass}
              />
            </div>
            <fieldset>
              <legend className={fieldLabelClass}>Gender</legend>
              {/* Native radios: arrow keys move between them, and the chosen one shows in the brand colour. */}
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {GENDERS.map((g) => (
                  <label
                    key={g}
                    className={cn(
                      "flex h-11 cursor-pointer items-center justify-center rounded-full border border-input bg-card text-small font-medium transition-colors",
                      "has-checked:border-primary has-checked:bg-accent has-checked:font-semibold has-checked:text-primary",
                      "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
                    )}
                  >
                    <input
                      type="radio"
                      name="profile-gender"
                      value={g}
                      checked={gender === g}
                      onChange={() => {
                        setGender(g);
                        setError(null);
                      }}
                      className="sr-only"
                    />
                    {GENDER_LABEL[g]}
                  </label>
                ))}
              </div>
            </fieldset>
            {error && (
              <p id="profile-details-error" role="alert" className={fieldErrorClass}>
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing(false)}
                className="h-11 w-full rounded-full text-small sm:w-auto sm:flex-1"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                aria-busy={saving}
                className="h-11 w-full rounded-full text-small font-semibold sm:w-auto sm:flex-1"
              >
                {saving && <LoaderCircle className="animate-spin" aria-hidden />} Save
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-1 basis-36 space-y-2.5">
              <dl className="space-y-2.5 text-small">
                <div>
                  <dt className="text-sm text-muted-foreground">Date of birth</dt>
                  <dd className="font-medium">
                    {savedDob ? (
                      <>
                        {formatDateLong(savedDob)}
                        {age !== null && <span className="text-foreground-2"> ({age} years)</span>}
                      </>
                    ) : (
                      <span className="text-foreground-2">Not added</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">Gender</dt>
                  <dd className="font-medium">
                    {user.gender ? GENDER_LABEL[user.gender] : <span className="text-foreground-2">Not added</span>}
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-muted-foreground">Used to fill in your bookings.</p>
            </div>
            <Button
              variant="outline"
              onClick={startEditing}
              aria-label="Edit your details"
              className="h-11 shrink-0 rounded-full px-4 text-sm font-semibold"
            >
              <Pencil aria-hidden /> Edit
            </Button>
          </div>
        )}
      </Surface>
    </section>
  );
}
