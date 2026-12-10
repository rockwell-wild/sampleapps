"use client";

import { useState } from "react";
import { Info, Lock } from "lucide-react";
import { formatMoney, type Currency } from "@/lib/money";
import type { ConfigModel, EvalResult, Selection } from "@/lib/rules";
import { ref } from "@/lib/rules/evaluate";
import { cn } from "@/lib/utils";

interface Props {
  model: ConfigModel;
  selection: Selection;
  evaluation: EvalResult;
  currency: Currency;
  unit: string;
  annual: boolean;
  onChange: (attributeId: string, value: string | string[]) => void;
}

/**
 * Renders any ConfigModel. Unavailable options stay focusable (aria-disabled, not `disabled`)
 * so keyboard and screen reader users can read WHY they are unavailable.
 */
export function ConfigPanel({
  model,
  selection,
  evaluation,
  currency,
  unit,
  annual,
  onChange,
}: Props) {
  // The unavailable option the visitor last tried to pick. Its reason is then shown as an alert, so a
  // click on a blocked option always answers with why, instead of silently doing nothing.
  const [tried, setTried] = useState<string | null>(null);
  return (
    <div className="grid gap-6">
      {model.attributes.map((attr) => {
        const current = evaluation.normalized[attr.id] ?? [];
        const userChoice = selection[attr.id];
        const userIds =
          userChoice === undefined ? [] : Array.isArray(userChoice) ? userChoice : [userChoice];
        return (
          <fieldset key={attr.id} className="grid gap-2">
            <legend className="mb-1 text-sm font-semibold">
              {attr.label}
              {attr.required ? <span className="sr-only"> (required)</span> : null}
              {attr.type === "multi" ? (
                <span className="ml-2 text-xs font-normal text-muted-foreground">choose any</span>
              ) : null}
            </legend>
            <div className="grid gap-2">
              {attr.options.map((opt) => {
                const r = ref(attr.id, opt.id);
                const st = evaluation.optionState[r]!;
                const checked = st.selected;
                const inputId = `opt-${attr.id}-${opt.id}`;
                const noteId = `${inputId}-note`;
                const blocked = st.disabled;
                const price = opt.price;
                const priceText =
                  price && price.amountMinor !== 0
                    ? price.mode === "flat"
                      ? `+${formatMoney(price.amountMinor, currency)}${annual ? " per year" : ""} flat`
                      : `+${formatMoney(price.amountMinor, currency)} per ${unit}${annual ? " per year" : ""}`
                    : null;
                return (
                  <div key={opt.id}>
                    <label
                      htmlFor={inputId}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3",
                        checked && "border-primary ring-1 ring-primary",
                        blocked && !st.included && "cursor-not-allowed opacity-70",
                      )}
                    >
                      <input
                        id={inputId}
                        type={attr.type === "single" ? "radio" : "checkbox"}
                        name={`attr-${attr.id}`}
                        checked={checked}
                        aria-disabled={blocked || undefined}
                        aria-describedby={st.reasons.length ? noteId : undefined}
                        className="mt-1 size-4 accent-[var(--primary)]"
                        onChange={() => {
                          if (blocked) {
                            if (!st.included) setTried(r);
                            return;
                          }
                          setTried(null);
                          if (attr.type === "single") onChange(attr.id, opt.id);
                          else
                            onChange(
                              attr.id,
                              userIds.includes(opt.id)
                                ? userIds.filter((x) => x !== opt.id)
                                : [...userIds, opt.id],
                            );
                        }}
                      />
                      {opt.swatch ? (
                        <span
                          aria-hidden
                          data-testid="swatch"
                          className="mt-0.5 size-5 shrink-0 rounded-full border border-black/20"
                          style={{ backgroundColor: opt.swatch }}
                        />
                      ) : null}
                      <span className="flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                          {opt.label}
                          {st.included ? (
                            <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                              <Lock aria-hidden className="size-3" /> Included
                            </span>
                          ) : null}
                          {priceText ? (
                            <span className="text-xs font-normal text-muted-foreground">
                              {st.included ? "(waived)" : priceText}
                            </span>
                          ) : null}
                        </span>
                        {opt.description ? (
                          <span className="block text-xs text-muted-foreground">
                            {opt.description}
                          </span>
                        ) : null}
                      </span>
                    </label>
                    {st.reasons.length ? (
                      <p
                        id={noteId}
                        role={tried === r && blocked ? "alert" : undefined}
                        data-testid={tried === r && blocked ? "option-blocked" : undefined}
                        className={cn(
                          "mt-1 flex items-start gap-1.5 pl-3 text-xs",
                          (checked && !st.included) || (tried === r && blocked)
                            ? "text-danger"
                            : "text-muted-foreground",
                          tried === r && blocked && "text-sm font-medium",
                        )}
                      >
                        <Info aria-hidden className="mt-0.5 size-3 shrink-0" />
                        <span>
                          {blocked && !st.included ? (
                            <span className="font-semibold">
                              {tried === r ? `${opt.label} can't be selected: ` : "Unavailable: "}
                            </span>
                          ) : null}
                          {st.reasons.join(" ")}
                          {tried === r && blocked && !st.included
                            ? " Change that first, then pick it again."
                            : ""}
                        </span>
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="sr-only" aria-live="polite">
              {current.length ? `${attr.label}: ${current.join(", ")}` : ""}
            </p>
          </fieldset>
        );
      })}
    </div>
  );
}
