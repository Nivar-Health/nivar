import {
  Activity,
  ArrowDown,
  Bandage,
  Droplets,
  HeartPulse,
  ScanLine,
  ShieldCheck,
  Syringe,
  TestTubeDiagonal,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import type { Catalog, ServiceCode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ArtPicture } from "./art-picture";
import { Container, Section, SectionTitle, buttonClass, inr, revealProps } from "./primitives";
import { CareCta } from "./whatsapp";
import "./services.css";

export type CareCategory = {
  id: "injections" | "iv-drips" | "wound-care" | "blood-tests" | "check-ups" | "ecg" | "doctor-consult" | "x-ray";
  tier: "nursing" | "also";
  name: string;
  ask: string;
  line: string;
  tileLine?: string;
  icon: LucideIcon;
  photo?: { src: string; square: string; alt: string; thumbPosition?: string; position?: string };
  from: number | null;
  exact?: boolean;
  /** Unified booking route (/book?service=..., /book?mode=rx&category=...). */
  bookHref?: string;
  /** Optional Rx badge when quote is confirmed from prescription. */
  rxRequired?: boolean;
  link?: { href: "#check-ups"; label: string };
  available?: boolean;
};

/**
 * Every home care service, driven by live catalogue prices.
 * Nursing & ECG cards own the rich lazy-loaded photography (Hero uses lightweight chips to avoid duplication).
 */
export function careCategories({ packages, services }: Pick<Catalog, "packages" | "services">): CareCategory[] {
  const packagePrices = packages.map((p) => p.price);
  const servicePrice = (code: ServiceCode) => services.find((s) => s.code === code)?.price ?? null;
  const all: CareCategory[] = [
    {
      id: "ecg",
      tier: "nursing",
      name: "Smart ECG",
      ask: "an ECG",
      line: "Bedside ECG reviewed live by a doctor.",
      tileLine: "Doctor-reviewed ECG.",
      icon: Activity,
      photo: {
        src: "/img/nurse-ecg-home.jpg",
        square: "/img/nurse-ecg-home.jpg",
        alt: "A Nivar nurse records a smart ECG for an older man on his sofa at home",
        position: "50% 30%",
        thumbPosition: "50% 30%",
      },
      from: servicePrice("ECG"),
      exact: true,
      bookHref: "/book?service=ECG",
    },
    {
      id: "injections",
      tier: "nursing",
      name: "Injections",
      ask: "an injection or vaccine",
      line: "B12, vaccines & prescribed shots.",
      tileLine: "B12 & vaccines.",
      icon: Syringe,
      photo: {
        src: "/img/nurse-injection-swab.jpg",
        square: "/img/nurse-injection-swab-1x1.jpg",
        alt: "A Nivar nurse presses a cotton swab to a man's upper arm after an injection at his dining table",
      },
      from: null,
      rxRequired: true,
      bookHref: "/book?mode=rx&category=injections",
    },
    {
      id: "iv-drips",
      tier: "nursing",
      name: "IV drips",
      ask: "an IV drip",
      line: "Prescribed IV infusions at home.",
      tileLine: "Prescribed drips.",
      icon: Droplets,
      photo: {
        src: "/img/nurse-iv-drip.jpg",
        square: "/img/nurse-iv-drip-1x1.jpg",
        alt: "A Nivar nurse adjusts an IV drip for an older woman resting in her armchair at home",
      },
      from: null,
      rxRequired: true,
      bookHref: "/book?mode=rx&category=iv-drips",
    },
    {
      id: "wound-care",
      tier: "nursing",
      name: "Wound care",
      ask: "wound care",
      line: "Sterile surgical & injury dressings.",
      tileLine: "Sterile dressings.",
      icon: Bandage,
      photo: {
        src: "/img/nurse-wound-care.jpg",
        square: "/img/nurse-wound-care-1x1.jpg",
        alt: "A Nivar nurse dresses an older man's forearm at his dining table",
      },
      from: null,
      rxRequired: true,
      bookHref: "/book?mode=rx&category=wound-care",
    },
    {
      id: "blood-tests",
      tier: "nursing",
      name: "Blood tests",
      ask: "a blood test",
      line: "Home sample pickup for partner lab.",
      tileLine: "RN sample pickup.",
      icon: TestTubeDiagonal,
      photo: {
        src: "/img/nurse-blood-sample.jpg",
        square: "/img/nurse-blood-sample-1x1.jpg",
        alt: "A Nivar nurse seals a blood sample tube in a specimen bag at a dining table, after collecting it at home",
        thumbPosition: "45% 45%",
      },
      from: null,
      rxRequired: true,
      bookHref: "/book?mode=rx&category=blood-tests",
    },
    {
      id: "check-ups",
      tier: "nursing",
      name: "Check-ups",
      ask: "a health check-up",
      line: "Vitals, sugar & ECG with doctor report.",
      tileLine: "Vitals + report.",
      icon: HeartPulse,
      photo: {
        src: "/img/nurse-bp-home-3x2.jpg",
        square: "/img/nurse-bp-home-3x2.jpg",
        alt: "A Nivar nurse checks blood pressure for an older woman at home",
        position: "50% 28%",
        thumbPosition: "45% 28%",
      },
      from: packagePrices.length ? Math.min(...packagePrices) : null,
      link: { href: "#check-ups", label: "Compare plans" },
    },
    {
      id: "doctor-consult",
      tier: "also",
      name: "Doctor's video consult",
      ask: "a doctor's video call",
      line: "KMC-registered Nivar doctor on video with your nurse at your side.",
      icon: Video,
      from: servicePrice("CONSULT"),
      exact: true,
      bookHref: "/book?service=CONSULT",
    },
    {
      id: "x-ray",
      tier: "also",
      name: "X-ray at home",
      ask: "an X-ray",
      line: "Portable X-ray at home.",
      icon: ScanLine,
      from: null,
      available: false,
    },
  ];
  return all.filter((c) => c.available !== false);
}

const TILE_SIZES = "calc(50vw - 26px)";
const CARD_SIZES = "(min-width: 1024px) 282px, (min-width: 768px) 46vw, 96px";
const noteLabel = (c: CareCategory) => (c.exact && c.from !== null ? inr(c.from) : undefined);

function PriceTag({
  from,
  exact = false,
  rxRequired = false,
  compact = false,
}: {
  from: number | null;
  exact?: boolean;
  rxRequired?: boolean;
  compact?: boolean;
}) {
  if (from === null) {
    if (!rxRequired) return null;
    return (
      <p className="nv-care-price">
        <span className="inline-flex items-center rounded-full bg-aqua px-2.5 py-0.5 text-caption font-semibold text-primary">
          Rx quote
        </span>
      </p>
    );
  }
  return (
    <p className={cn("nv-care-price flex items-baseline", compact ? "gap-1 md:gap-1.5" : "gap-1.5")}>
      {!exact && <span className="text-small font-medium text-ink-2">from</span>}
      <span
        className={cn(
          "font-semibold text-ink tabular-nums",
          compact
            ? "text-[1.0625rem] leading-[1.3] md:text-[1.375rem] md:leading-none md:tracking-[-0.02em]"
            : "text-[1.375rem] leading-none tracking-[-0.02em]",
        )}
      >
        {inr(from)}
      </span>
    </p>
  );
}

function CareMedia({ c }: { c: CareCategory }) {
  if (c.photo) {
    const { src, square, alt, thumbPosition = "50% 50%", position = "50% 50%" } = c.photo;
    return (
      <div className="nv-care-media" style={{ "--nv-care-thumb": thumbPosition, "--nv-care-pos": position } as CSSProperties}>
        <ArtPicture
          alt={alt}
          sources={[{ media: "(width < 40rem)", src: square, sizes: TILE_SIZES }]}
          fallback={{ src, sizes: CARD_SIZES }}
          imgClassName="nv-care-photo object-cover"
        />
      </div>
    );
  }
  return (
    <div className="nv-care-media">
      <c.icon aria-hidden className="size-12 text-primary" strokeWidth={1.75} />
    </div>
  );
}

function NursingCard({ c }: { c: CareCategory }) {
  const titleId = `service-${c.id}-title`;
  return (
    <article
      id={`service-${c.id}`}
      aria-labelledby={titleId}
      data-featured={c.id === "ecg" ? "" : undefined}
      className="nv-care-card"
    >
      <CareMedia c={c} />
      <div className="nv-care-text">
        <h3 id={titleId} className="nv-care-name">
          {c.name}
        </h3>
        {c.tileLine && <p className="nv-care-tileline sm:hidden">{c.tileLine}</p>}
        <p className={cn("mt-1 text-small text-pretty text-ink-2", c.tileLine && "max-sm:hidden")}>{c.line}</p>
      </div>
      <div className="nv-care-foot max-sm:hidden">
        <PriceTag from={c.from} exact={c.exact} rxRequired={c.rxRequired} />
        {c.link ? (
          <a href={c.link.href} className={buttonClass("secondary", "nv-care-cta")}>
            {c.link.label}
            <ArrowDown aria-hidden strokeWidth={2.25} />
          </a>
        ) : (
          <CareCta
            name={c.name}
            ask={c.ask}
            from={c.from}
            bookHref={c.bookHref}
            priceLabel={noteLabel(c)}
            className="nv-care-cta"
          />
        )}
      </div>
      <div className="nv-care-act sm:hidden">
        {c.from !== null ? (
          <p className="nv-care-act-price" data-exact={c.exact ? "" : undefined}>
            {!c.exact && <span>from</span>}
            {inr(c.from)}
          </p>
        ) : c.rxRequired ? (
          <p className="nv-care-act-price">Rx</p>
        ) : null}
        {c.link ? (
          <a href={c.link.href} className="nv-care-go">
            {c.link.label}
            <ArrowDown aria-hidden className="size-4 shrink-0" strokeWidth={2.25} />
          </a>
        ) : (
          <CareCta
            name={c.name}
            ask={c.ask}
            from={c.from}
            bookHref={c.bookHref}
            priceLabel={noteLabel(c)}
            appearance="link"
            compactLabel
            className="nv-care-go"
          />
        )}
      </div>
    </article>
  );
}

function AlsoRow({ c }: { c: CareCategory }) {
  return (
    <li id={`service-${c.id}`} className="nv-care-row">
      <div className="nv-care-row-main">
        <span aria-hidden className="nv-care-row-icon">
          <c.icon strokeWidth={1.9} />
        </span>
        <div className="nv-care-row-text">
          <h3 className="nv-care-row-name">{c.name}</h3>
          <p className="nv-care-row-line text-pretty">{c.line}</p>
        </div>
        <PriceTag from={c.from} exact={c.exact} compact />
      </div>
      <CareCta
        name={c.name}
        ask={c.ask}
        from={c.from}
        bookHref={c.bookHref}
        priceLabel={noteLabel(c)}
        appearance="link"
        className="nv-care-row-go md:hidden"
      />
      <CareCta
        name={c.name}
        ask={c.ask}
        from={c.from}
        bookHref={c.bookHref}
        priceLabel={noteLabel(c)}
        className="nv-care-cta max-md:hidden"
      />
    </li>
  );
}

/**
 * Deduplicated Services section: owns the 6 rich lazy-loaded photo cards + doctor video consult row,
 * without duplicating Hero's Upload Rx banner or 3-metric trust bar.
 */
export function Services({ catalog }: { catalog: Pick<Catalog, "packages" | "services"> }) {
  const categories = careCategories(catalog);
  const nursing = categories.filter((c) => c.tier === "nursing");
  const also = categories.filter((c) => c.tier === "also");
  return (
    <Section id="services" titleId="services-title" tone="white">
      <Container className="flex flex-col">
        <SectionTitle
          id="services-title"
          title="What your nurse can do at home."
          lede="Full-time KSNC nurses, with a Nivar doctor on video whenever needed."
        />

        <span id="services-nursing" aria-hidden className="block scroll-mt-24" />
        <ul role="list" aria-label="Core home nursing services" {...revealProps(0)} className="nv-care-grid mt-5 sm:mt-10 lg:mt-12">
          {nursing.map((c) => (
            <li key={c.id} className="nv-care-item">
              <NursingCard c={c} />
            </li>
          ))}
        </ul>

        <p className="mt-4 flex items-center gap-2 text-note text-ink-2 sm:mt-5 sm:text-small">
          <ShieldCheck aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.1} />
          <span>Rx required for injections &amp; IV drips · Full price confirmed upfront, ₹0 travel fee.</span>
        </p>

        {also.length > 0 && (
          <ul role="list" aria-label="Additional home care" {...revealProps(0)} className="nv-care-also mt-5 sm:mt-8">
            {also.map((c) => (
              <AlsoRow key={c.id} c={c} />
            ))}
          </ul>
        )}
      </Container>
    </Section>
  );
}
