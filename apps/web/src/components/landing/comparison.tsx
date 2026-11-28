import { Check, Minus } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { SITE } from "@/lib/site-facts";
import { Container, Section, SectionTitle, revealProps } from "./primitives";
import "./comparison.css";

type Col = "nivar" | "opd" | "compounder";
type MarkKind = "yes" | "partly" | "no";
type Cell = { mark: MarkKind; text: string; go?: boolean };

const COLUMNS: readonly { id: Col; name: string }[] = [
  { id: "nivar", name: "Nivar at home" },
  { id: "opd", name: "Hospital OPD" },
  { id: "compounder", name: "Local compounder" },
];

const SAY: Record<MarkKind, string> = { yes: "Yes.", partly: "Partly.", no: "No." };

/** Short 1-sentence mobile verdicts under the comparator switch. */
const VERDICT: Record<Exclude<Col, "nivar">, string> = {
  opd: "Skip travel and queues for routine care — go to a hospital for emergencies or scans.",
  compounder: "With Nivar, you get a full-time KSNC nurse, live doctor video, and a signed report.",
};

/** 5 high-signal rows comparing Nivar at home vs Hospital OPD vs Local compounder. */
const ROWS: readonly { label: string; cells: readonly [Cell, Cell, Cell] }[] = [
  {
    label: "Home slot vs queue",
    cells: [
      { mark: "yes", text: `Booked slot, ${SITE.hours.range}` },
      { mark: "no", text: "Travel & wait" },
      { mark: "partly", text: "When free" },
    ],
  },
  {
    label: "Full-time KSNC RN",
    cells: [
      { mark: "yes", text: "Employed & trained" },
      { mark: "yes", text: "Hospital nurses" },
      { mark: "partly", text: "Varies" },
    ],
  },
  {
    label: "Live ECG + doctor video",
    cells: [
      { mark: "yes", text: "Smart ECG + KMC doctor" },
      { mark: "yes", text: "Separate counters" },
      { mark: "no", text: "Not usually" },
    ],
  },
  {
    label: "Upfront price, ₹0 travel",
    cells: [
      { mark: "yes", text: "Confirmed upfront + report" },
      { mark: "partly", text: "Tests billed extra" },
      { mark: "partly", text: "Spot pricing" },
    ],
  },
  {
    label: "Emergencies & scans",
    cells: [
      { mark: "no", text: "Not emergency · Call 112 / 108" },
      { mark: "yes", text: "On site", go: true },
      { mark: "no", text: "No" },
    ],
  },
];

/**
 * "How Nivar compares": 5 high-signal rows with Nivar's raised jade spine, CSS-only mobile
 * radio toggle, and honest emergency guidance.
 */
export function Comparison() {
  return (
    <Section id="compare" tone="aqua" titleId="compare-title">
      <Container>
        <SectionTitle
          id="compare-title"
          title="How Nivar compares."
          lede="Honest comparison — including when a hospital is the right choice."
        />

        <div className="nv-cmp mt-5 sm:mt-10 lg:mt-12">
          <fieldset className="nv-cmp-switch">
            <legend className="nv-cmp-legend">Compare Nivar with</legend>
            <div className="nv-cmp-seg">
              {COLUMNS.slice(1).map((c, i) => (
                <label key={c.id} className="nv-cmp-pill">
                  <input type="radio" name="nv-cmp-with" value={c.id} defaultChecked={i === 0} className="sr-only" />
                  {c.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="nv-cmp-verdict">
            {COLUMNS.slice(1).map((c) => (
              <p key={c.id} data-verdict={c.id}>
                {VERDICT[c.id as keyof typeof VERDICT]}
              </p>
            ))}
          </div>

          <div {...revealProps(0)} className="nv-cmp-sheet">
            <div className="nv-cmp-scroll">
              <div className="nv-cmp-grid">
                <div aria-hidden className="nv-cmp-spine" />
                <table className="nv-cmp-table">
                  <caption className="sr-only">
                    How a Nivar nurse at home compares with a hospital OPD and a local compounder
                  </caption>
                  <thead>
                    <tr>
                      <td />
                      {COLUMNS.map((c) => (
                        <th key={c.id} scope="col" data-col={c.id}>
                          {c.id === "nivar" && <LogoMark variant="light" className="nv-cmp-logo" />}
                          {c.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ROWS.map((r) => (
                      <tr key={r.label}>
                        <th scope="row">
                          {r.label
                            .split(/(\S+-\S+)/)
                            .map((part, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{part}</span> : part))}
                        </th>
                        {r.cells.map((cell, i) => (
                          <td key={COLUMNS[i].id} data-col={COLUMNS[i].id} data-go={cell.go ? "" : undefined}>
                            <Mark kind={cell.mark} />
                            <span className="sr-only">{SAY[cell.mark]} </span>
                            {cell.go && (
                              <span className="nv-cmp-go">
                                Go here<span className="sr-only">.</span>
                              </span>
                            )}
                            <span className="nv-cmp-say">{cell.text}</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}

function Mark({ kind }: { kind: MarkKind }) {
  return (
    <span aria-hidden className="nv-cmp-mark" data-mark={kind}>
      {kind === "yes" && <Check strokeWidth={3} />}
      {kind === "no" && <Minus strokeWidth={3} />}
    </span>
  );
}
