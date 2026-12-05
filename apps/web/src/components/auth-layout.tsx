import type { ReactNode } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { newsreader } from "@/app/accent-font";
import { EcgLine } from "@/components/brand/ecg-line";
import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

/**
 * Split sign-in layout. Desktop: dark brand panel on faint ECG paper with a single
 * trace on the left, form on the right. Mobile: a dark brand header with the logo centred, then the
 * form on a rounded sheet.
 */
export function AuthLayout({
  eyebrow,
  headline,
  headlineAs: Headline = "h1",
  points,
  footnote,
  children,
}: {
  eyebrow: string;
  headline: ReactNode;
  /**
   * The brand panel only shows from 1024px. Pass "p" when the form carries the page's h1 itself,
   * so the page has exactly one h1 at every width.
   */
  headlineAs?: "h1" | "p";
  points: string[];
  footnote?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn(newsreader.variable, "flex min-h-dvh flex-1 flex-col lg:flex-row")}>
      {/* Brand panel (desktop) */}
      <aside className="theme-pine relative hidden overflow-hidden lg:flex lg:w-[46%] lg:max-w-[720px] lg:flex-col xl:w-1/2">
        <div aria-hidden className="absolute inset-0 bg-ecg-grid-dark" />

        <div className="relative flex flex-1 flex-col px-12 py-10 xl:px-16">
          <Link href="/" className="inline-flex min-h-11 w-fit items-center rounded-md focus-ring">
            <Logo size="md" variant="light" />
          </Link>

          <div className="mt-auto max-w-md pb-6">
            <p className="text-sm font-medium text-muted-foreground">{eyebrow}</p>
            <Headline className="mt-4 font-display text-[2.6rem] leading-[1.08] text-balance text-foreground xl:text-5xl">
              {headline}
            </Headline>
            <ul className="mt-8 flex flex-col gap-3.5">
              {points.map((point) => (
                <li key={point} className="flex items-start gap-3 text-small leading-snug text-pretty text-foreground-2">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ring-1 ring-border-strong">
                    <Check className="size-3 text-signal" strokeWidth={2.5} aria-hidden />
                  </span>
                  {point}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="relative h-36">
          <EcgLine
            beats={5}
            className="absolute inset-x-0 bottom-10 h-28"
            strokeClassName="stroke-white/30"
            glowClassName="stroke-signal"
            thin
          />
        </div>

        {footnote && (
          <div className="relative border-t border-border px-12 py-5 text-sm text-muted-foreground xl:px-16">
            {footnote}
          </div>
        )}
      </aside>

      {/* Mobile brand header: the logo centred on the dark ECG paper, one quiet line beneath. */}
      <header className="theme-pine relative flex min-h-[clamp(15rem,34dvh,19rem)] flex-col justify-center overflow-hidden px-5 pt-[max(2rem,calc(env(safe-area-inset-top)+1rem))] pb-16 lg:hidden">
        <div aria-hidden className="absolute inset-0 bg-ecg-grid-dark opacity-70" />
        <div
          aria-hidden
          className="absolute -top-28 left-1/2 size-80 -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(95_214_166/0.2),transparent)]"
        />
        <div className="relative flex flex-col items-center text-center">
          {/* The hit area reaches 44px without moving the logo. */}
          <Link href="/" className="relative rounded-lg focus-ring before:absolute before:-inset-2">
            <Logo size="lg" variant="light" />
          </Link>
          <p className="mt-2.5 text-sm font-medium text-on-pine-2">{eyebrow}</p>
        </div>
        <EcgLine
          beats={3}
          className="absolute inset-x-0 bottom-6 h-12"
          strokeClassName="stroke-white/35"
          glowClassName="stroke-signal"
          thin
        />
      </header>

      {/* Form column. From tablet width the form sits in the middle of the space below the header. */}
      <main className="relative -mt-7 flex flex-1 flex-col rounded-t-[1.75rem] bg-background px-6 pt-9 pb-[max(2rem,calc(env(safe-area-inset-bottom)+1rem))] shadow-[0_-12px_32px_-20px_rgb(1_43_54/0.5)] sm:px-8 md:justify-center lg:mt-0 lg:items-center lg:rounded-none lg:px-12 lg:pb-10 lg:shadow-none">
        {/* Phones: the column fills the sheet so a form can pin its footer to the bottom. */}
        <div className="mx-auto flex w-full max-w-[400px] flex-1 animate-fade-up flex-col md:flex-none">{children}</div>
      </main>
    </div>
  );
}
