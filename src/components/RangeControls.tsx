// The toolbar's range controls, on pages that show a date range: the range menu (presets and a
// month grid), Today, and ‹ › to the previous and next period.

import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Floating } from "@paulbayfield/ui";
import { useApp } from "../lib/app";
import { today } from "../lib/dates";
import { RANGES, rangeDays, rangeLabel, rangeParams, shiftRange } from "../lib/range";
import { useSettings } from "../lib/settings";
import { MonthGrid } from "./MonthGrid";

export function RangeControls() {
  return (
    <>
      <RangeMenu />
      <TodayButton />
      <PrevNext />
    </>
  );
}

function RangeMenu() {
  const { t, f } = useSettings();
  const { query, setQuery, me } = useApp();
  const current = rangeParams(query);
  const [open, setOpen] = useState<"menu" | "custom" | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const days = rangeDays(query, me);

  return (
    <div className="menu-anchor range-menu">
      <button ref={anchor} className={`text-button${open ? " active" : ""}`} onClick={() => setOpen(open ? null : "menu")} aria-haspopup="menu">
        {rangeLabel(query, t, f)} <ChevronDown size={14} />
      </button>
      {open === "menu" && (
        <Floating anchor={anchor} onClose={() => setOpen(null)} className="menu-floating">
          <div className="menu" role="menu">
            {RANGES.map((r) => (
              <button
                key={r.id}
                role="menuitemradio"
                aria-checked={current.range === r.id}
                className={current.range === r.id ? "active" : ""}
                onClick={() => {
                  setQuery({ range: r.id, from: undefined, to: undefined });
                  setOpen(null);
                }}
              >
                <span>{t(r.label)}</span>
                {current.range === r.id ? <Check size={14} /> : r.key ? <kbd>{r.key}</kbd> : null}
              </button>
            ))}
            <div className="menu-separator" />
            <button className={current.from ? "active" : ""} onClick={() => setOpen("custom")}>
              <span>{t("customRange")}</span>
              {current.from && <Check size={14} />}
            </button>
          </div>
        </Floating>
      )}
      {open === "custom" && (
        <Floating anchor={anchor} onClose={() => setOpen(null)} className="picker-month">
          <div className="picker-hint">{t("pickRange")}</div>
          <MonthGrid
            range={days.from ? { from: days.from, to: days.to } : null}
            max={today(me.timezone)}
            onPickRange={(r) => {
              setQuery({ range: undefined, from: r.from, to: r.to });
              setOpen(null);
            }}
          />
        </Floating>
      )}
    </div>
  );
}

function TodayButton() {
  const { t } = useSettings();
  const { setQuery } = useApp();
  return (
    <button className="text-button wide-only" title={`${t("today")} (T)`} onClick={() => setQuery({ range: "today", from: undefined, to: undefined })}>
      {t("today")}
    </button>
  );
}

function PrevNext() {
  const { t } = useSettings();
  const { query, setQuery, me } = useApp();
  const prev = shiftRange(query, me, -1);
  const next = shiftRange(query, me, 1);
  return (
    <div className="button-group">
      <button className="icon-button" aria-label={t("previous")} title={`${t("previous")} (K)`} disabled={!prev} onClick={() => prev && setQuery({ range: undefined, ...prev })}>
        <ChevronLeft />
      </button>
      <button className="icon-button" aria-label={t("next")} title={`${t("next")} (J)`} disabled={!next} onClick={() => next && setQuery({ range: undefined, ...next })}>
        <ChevronRight />
      </button>
    </div>
  );
}
