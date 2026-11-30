import Link from "next/link";
import type { JSX, ReactNode } from "react";
import { CalendarCheck2, ChevronRight, FileText } from "lucide-react";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { CALLBACK_HREF, buttonClass, inr, type ButtonSize } from "./primitives";

export const WHATSAPP_MESSAGE = "Hi Nivar, I'd like to book a home visit.";

/** A wa.me link with a prefilled message, or null while no WhatsApp number is set (site-facts.ts). */
export function whatsappHref(message: string = WHATSAPP_MESSAGE): string | null {
  if (!SITE.whatsapp) return null;
  return `https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(message)}`;
}

/** The WhatsApp glyph (Simple Icons, 24 grid). Decorative: the link around it carries the name. */
export function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className={cn("shrink-0", className)}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  );
}

/** A WhatsApp link that opens the app (or WhatsApp Web) in a new tab. */
export function WhatsAppLink({
  href,
  className,
  title,
  children,
}: {
  href: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={className}>
      {children}
      <span className="sr-only"> (opens WhatsApp)</span>
    </a>
  );
}

/** Who a visit is for: the callback form's "For" pills (callback-form.tsx WHO_FOR). */
export type WhoFor = "Myself" | "A parent" | "A child" | "Someone else";

/**
 * Prefill for the callback form. Its click listener reads these from any `a[data-need], a[data-for]`:
 * `data-for` picks the "For" pill, `data-need` fills an empty note and `data-need-label` names the
 * "Asking about" chip. Undefined values leave the attribute out.
 */
function prefill(need?: string, needLabel?: string, forWho?: WhoFor) {
  return { "data-need": need, "data-need-label": needLabel, "data-for": forWho };
}

/**
 * Primary unified booking CTA paired with a callback option (and optional secondary WhatsApp shortcut
 * when NEXT_PUBLIC_WHATSAPP_NUMBER is configured).
 */
export function ContactCtas({
  bookHref = "/book",
  bookLabel = "Book a visit",
  message,
  size = "lg",
  tone = "light",
  className,
  buttonClassName,
  need,
  needLabel,
  forWho,
  quiet = false,
}: {
  bookHref?: string;
  bookLabel?: string;
  message?: string;
  size?: ButtonSize;
  tone?: "light" | "dark";
  className?: string;
  buttonClassName?: string;
  need?: string;
  needLabel?: string;
  forWho?: WhoFor;
  /** Mid-page: primary booking CTA uses jade/inverse instead of marigold. */
  quiet?: boolean;
}) {
  const wa = whatsappHref(message);
  const primaryVariant = quiet ? (tone === "dark" ? "inverse" : "primary") : "accent";
  const secondaryVariant = tone === "dark" ? "inverse" : "secondary";
  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      <div className="flex flex-col gap-2.5 min-[420px]:flex-row min-[420px]:flex-wrap">
        <Link href={bookHref} className={buttonClass(primaryVariant, buttonClassName, size)}>
          <CalendarCheck2 aria-hidden className="size-4.5" strokeWidth={2} />
          {bookLabel}
        </Link>
        {/* Plain in-page anchor: keeps query strings and scrolls natively to #callback. */}
        <a
          href={CALLBACK_HREF}
          className={buttonClass(secondaryVariant, buttonClassName, size)}
          {...prefill(need, needLabel, forWho)}
        >
          Request a callback
        </a>
      </div>
      {wa && (
        <p className={cn("flex flex-wrap items-center gap-x-1.5 text-note", tone === "dark" ? "text-on-pine-2" : "text-ink-2")}>
          <span>Prefer WhatsApp?</span>
          <WhatsAppLink
            href={wa}
            className={cn(
              "-my-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 font-semibold underline underline-offset-2 focus-ring",
              tone === "dark" ? "text-mint-glow hover:text-white" : "text-primary hover:text-primary-hover",
            )}
          >
            <WhatsAppIcon className="size-3.5" />
            Chat with us
          </WhatsAppLink>
        </p>
      )}
    </div>
  );
}

/**
 * One service or package CTA navigating directly into Nivar's unified booking flow (/book):
 * - Fixed-price service/package -> /book?service=<CODE> or /book?package=<slug>
 * - Prescription / quote-required nursing -> /book?mode=rx&category=<slug>
 * Falls back cleanly to #callback only when explicitly requested without a bookHref.
 */
export function CareCta({
  name,
  ask,
  from,
  bookHref,
  priceLabel,
  forWho,
  tone = "light",
  size = "md",
  fullWidth = false,
  need,
  needLabel,
  label,
  className,
  appearance = "button",
  compactLabel = false,
}: {
  name: string;
  ask: string;
  from: number | null;
  bookHref?: string;
  priceLabel?: string;
  forWho?: WhoFor;
  tone?: "light" | "dark";
  size?: "md" | "lg";
  fullWidth?: boolean;
  need?: string;
  needLabel?: string;
  label?: string;
  className?: string;
  appearance?: "button" | "link";
  compactLabel?: boolean;
}): JSX.Element {
  const link = appearance === "link";
  const width = fullWidth && "w-full";
  const chevron = link && <ChevronRight aria-hidden className="size-4 shrink-0" strokeWidth={2.25} />;
  const priced = from !== null;
  const isRx = Boolean(bookHref?.includes("mode=rx"));

  if (bookHref) {
    const visibleText = label ?? (compactLabel ? (isRx ? "Upload Rx" : "Book") : isRx ? "Upload Rx" : "Book");
    return (
      <Link
        href={bookHref}
        className={link ? cn(width, className) : buttonClass(tone === "dark" ? "inverse" : "secondary", cn(width, className), size)}
      >
        {!link && (isRx ? <FileText aria-hidden className="size-4" strokeWidth={2} /> : <CalendarCheck2 aria-hidden className="size-4" strokeWidth={2} />)}
        <span aria-hidden>{visibleText}</span>
        <span className="sr-only">{`${visibleText}: ${name}`}</span>
        {chevron}
      </Link>
    );
  }

  const composed = priced
    ? `I'd like to book ${ask} at home (${priceLabel ?? `from ${inr(from)}`}).`
    : `Please tell me the price for ${ask} at home.`;
  return (
    <a
      href={CALLBACK_HREF}
      className={link ? cn(width, className) : buttonClass(tone === "dark" ? "inverse" : "secondary", cn(width, className), size)}
      {...prefill(need ?? composed, needLabel ?? name, forWho)}
    >
      {label ??
        (priced ? (
          <>
            <span aria-hidden>Request this visit</span>
            <span className="sr-only">{`Request this visit: ${name}`}</span>
          </>
        ) : (
          <>
            Get the price<span className="sr-only">{` for ${name}`}</span>
          </>
        ))}
      {chevron}
    </a>
  );
}

/**
 * "WhatsApp us": desktop/tablet floating action button (>= 640px). Hidden below `sm` so it never
 * collides with the persistent mobile bottom bar (mobile users reach WhatsApp via inline Hero,
 * QuickBook, FAQ, Callback, Footer, and Menu links). On its own it is a fixed labelled pill;
 * `docked` drops fixed positioning for the corner cluster (take-a-minute/cluster.tsx) and renders
 * a 56px circle so the corner stack never reaches into the content column.
 * Renders nothing while no WhatsApp number is set.
 */
export function WhatsAppFab({ docked = false, className }: { docked?: boolean; className?: string } = {}) {
  const href = whatsappHref();
  if (!href) return null;
  return (
    <WhatsAppLink
      href={href}
      title="WhatsApp us"
      className={cn(
        "hidden items-center rounded-full bg-whatsapp text-base font-semibold text-whatsapp-ink shadow-[0_16px_32px_-12px_rgb(7_59_40/0.55)] ring-1 ring-whatsapp-ink/10 transition-[background-color,translate,scale] duration-180 ease-standard select-none hover:-translate-y-0.5 hover:bg-whatsapp-hover focus-ring active:scale-[0.97] active:bg-whatsapp-hover active:duration-90 motion-reduce:active:scale-100 sm:inline-flex",
        docked
          ? "size-14 justify-center p-0"
          : "fixed right-6 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-40 h-14 gap-2.5 pr-5 pl-4",
        className,
      )}
    >
      <WhatsAppIcon className="size-6" />
      <span className={docked ? "sr-only" : undefined}>WhatsApp us</span>
    </WhatsAppLink>
  );
}
