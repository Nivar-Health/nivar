"use client";

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { searchMedicines, type MedicineSuggestion } from "@/lib/medicine-catalog";
import { cn } from "@/lib/utils";

/**
 * Free-text medicine name with a searchable suggestion list (ARIA 1.2 combobox, list autocomplete).
 * Picking a suggestion is optional: whatever is typed is kept as written. A custom listbox rather
 * than <datalist>, which mobile Safari renders poorly.
 *
 * Keys: ArrowDown / ArrowUp move through suggestions (ArrowDown also opens), Enter picks the
 * highlighted one, Escape closes the list. Enter never submits the surrounding form from here;
 * pass `onEnter` to act on it (e.g. a quick-add bar).
 */
export function MedicineCombobox({
  value,
  onChange,
  onPick,
  onEnter,
  id,
  placeholder = "Medicine name",
  autoFocus,
  invalid,
  className,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Called after a suggestion is chosen (the value has already been set to its label). */
  onPick?: (item: MedicineSuggestion) => void;
  /** Enter pressed with no suggestion highlighted. */
  onEnter?: (value: string) => void;
  id?: string;
  placeholder?: string;
  autoFocus?: boolean;
  invalid?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (i: number) => `${baseId}-opt-${i}`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const results = useMemo(() => (open ? searchMedicines(value, 8) : []), [open, value]);
  // Nothing to suggest once the field already holds the only match.
  const visible =
    open && results.length > 0 && !(results.length === 1 && results[0].label.toLowerCase() === value.trim().toLowerCase());
  const activeIndex = visible && active < results.length ? active : -1;

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  const pick = (item: MedicineSuggestion) => {
    onChange(item.label);
    close();
    onPick?.(item);
  };

  const move = (next: number) => {
    setActive(next);
    // Keep the highlighted option in view inside the scrolling list.
    window.requestAnimationFrame(() => {
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        if (!visible) {
          setOpen(true);
          setActive(0);
          return;
        }
        move(activeIndex + 1 >= results.length ? 0 : activeIndex + 1);
        return;
      }
      case "ArrowUp": {
        if (!visible) return;
        e.preventDefault();
        move(activeIndex <= 0 ? results.length - 1 : activeIndex - 1);
        return;
      }
      case "Enter": {
        e.preventDefault();
        if (visible && activeIndex >= 0) {
          pick(results[activeIndex]);
          return;
        }
        close();
        onEnter?.(value);
        return;
      }
      case "Escape": {
        if (visible) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        return;
      }
      case "Tab":
        close();
        return;
      default:
        return;
    }
  };

  const firstWord = value.trim().toLowerCase().split(/\s+/)[0] ?? "";

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="sentences"
        spellCheck={false}
        enterKeyHint="done"
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          if (value.trim()) setOpen(true);
        }}
        onBlur={close}
        onKeyDown={onKeyDown}
        className={cn("h-11 bg-white font-medium md:h-9", className)}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Medicine suggestions"
        hidden={!visible}
        className="absolute inset-x-0 top-full z-40 mt-1 max-h-[min(20rem,50vh)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      >
        {visible &&
          results.map((item, i) => (
            <li
              key={item.label}
              id={optionId(i)}
              role="option"
              aria-selected={i === activeIndex}
              // Keep focus in the input so blur does not close the list before the tap lands.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(item)}
              onMouseMove={() => {
                if (i !== activeIndex) setActive(i);
              }}
              className={cn(
                "flex min-h-11 cursor-pointer flex-col justify-center rounded-lg px-3 py-1.5 text-base md:min-h-9 md:text-sm",
                i === activeIndex ? "bg-[#E4EFF2] text-[#013A48]" : "text-foreground",
              )}
            >
              <Highlighted text={item.label} word={firstWord} />
            </li>
          ))}
      </ul>
      <p className="sr-only" aria-live="polite">
        {visible ? `${results.length} suggestion${results.length === 1 ? "" : "s"}` : ""}
      </p>
    </div>
  );
}

function Highlighted({ text, word }: { text: string; word: string }) {
  const at = word ? text.toLowerCase().indexOf(word) : -1;
  if (at < 0) return <span className="break-words">{text}</span>;
  return (
    <span className="break-words">
      {text.slice(0, at)}
      <strong className="font-semibold">{text.slice(at, at + word.length)}</strong>
      {text.slice(at + word.length)}
    </span>
  );
}
