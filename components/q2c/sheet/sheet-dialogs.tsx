"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/field";
import { ALL_COLS, DEFAULT_HIDDEN } from "@/components/q2c/sheet/columns";
import type { Subtotal } from "@/components/q2c/sheet/layout";
import { formatBps, formatMoney, type Currency } from "@/lib/money";
import { APPROVAL_LIMIT_TEXT } from "@/lib/pricing/types";

/**
 * The pricing sheet's dialogs. They hold no state: the sheet owns what they edit, so a draft survives
 * closing and reopening exactly as before the split.
 */

export function GroupDialog({
  open,
  onClose,
  count,
  name,
  onName,
  names,
  busy,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  /** How many lines are selected. */
  count: number;
  name: string;
  onName: (v: string) => void;
  /** Group names already on the order, offered as suggestions. */
  names: string[];
  busy: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Group lines">
      <p className="text-sm text-muted-foreground">
        Name a group for the {count} selected {count === 1 ? "line" : "lines"}. They move together
        and can be folded under one header. Reusing a name adds them to that group.
      </p>
      <label htmlFor="group-name" className="text-sm font-medium">
        Group name
      </label>
      <Input
        id="group-name"
        data-testid="group-name"
        value={name}
        maxLength={40}
        list="group-names"
        onChange={(e) => onName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
      <datalist id="group-names">
        {names.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || name.trim() === ""} onClick={onSubmit}>
          Group
        </Button>
      </div>
    </Dialog>
  );
}

export function ColumnsDialog({
  open,
  onClose,
  hidden,
  onHidden,
}: {
  open: boolean;
  onClose: () => void;
  hidden: string[];
  onHidden: (next: string[]) => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Columns">
      <p className="text-sm text-muted-foreground">
        Choose what the sheet shows. Your view is saved in this browser.
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {ALL_COLS.filter((c) => c.optional).map((c) => (
          <li key={c.id}>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!hidden.includes(c.id)}
                onChange={(e) =>
                  onHidden(e.target.checked ? hidden.filter((h) => h !== c.id) : [...hidden, c.id])
                }
              />
              {c.label}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={() => onHidden(DEFAULT_HIDDEN)}>
          Reset view
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  );
}

export function HeaderDiscountDialog({
  open,
  onClose,
  subtotals,
  currency,
  scope,
  onScope,
  pct,
  onPct,
  selectedCount,
  busy,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  subtotals: Subtotal[];
  currency: Currency;
  /** "all", "selected" or a category key from `subtotals`. */
  scope: string;
  onScope: (v: string) => void;
  pct: string;
  onPct: (v: string) => void;
  selectedCount: number;
  busy: boolean;
  onApply: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Header discounts">
      <p className="text-sm text-muted-foreground">
        Set one negotiated discount on a whole subtotal or on the grand total. It is written to each
        line in scope (replacing its current discount) and repriced on the server. Above{" "}
        {APPROVAL_LIMIT_TEXT} needs approval.
      </p>
      <table className="w-full text-sm">
        <caption className="sr-only">Subtotals by category</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="py-1">
              Scope
            </th>
            <th scope="col" className="py-1 text-right">
              Lines
            </th>
            <th scope="col" className="py-1 text-right">
              List
            </th>
            <th scope="col" className="py-1 text-right">
              Net
            </th>
            <th scope="col" className="py-1 text-right">
              Margin
            </th>
          </tr>
        </thead>
        <tbody>
          {subtotals.map((g) => (
            <tr key={g.key} className="border-t border-border">
              <th scope="row" className="py-1 text-left font-medium">
                {g.label}
              </th>
              <td className="py-1 text-right tabular-nums">{g.count}</td>
              <td className="py-1 text-right tabular-nums">{formatMoney(g.list, currency)}</td>
              <td className="py-1 text-right tabular-nums">{formatMoney(g.net, currency)}</td>
              <td className="py-1 text-right tabular-nums">{formatBps(g.margin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <div>
          <label htmlFor="hd-scope" className="text-sm font-medium">
            Apply to
          </label>
          <select
            id="hd-scope"
            value={scope}
            onChange={(e) => onScope(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-border bg-card px-2 text-sm"
          >
            <option value="all">Grand total (all lines)</option>
            {subtotals
              .filter((g) => g.key !== "all")
              .map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label} subtotal
                </option>
              ))}
            {selectedCount ? (
              <option value="selected">{selectedCount} selected lines</option>
            ) : null}
          </select>
        </div>
        <div>
          <label htmlFor="hd-pct" className="text-sm font-medium">
            Discount %
          </label>
          <Input
            id="hd-pct"
            inputMode="decimal"
            value={pct}
            onChange={(e) => onPct(e.target.value)}
            className="mt-1"
          />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || pct.trim() === ""} onClick={onApply}>
          Apply discount
        </Button>
      </div>
    </Dialog>
  );
}

export function PasteRowsDialog({
  open,
  onClose,
  text,
  onText,
  errors,
  busy,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  text: string;
  onText: (v: string) => void;
  errors: string[];
  busy: boolean;
  onImport: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Paste rows">
      <p className="text-sm text-muted-foreground">
        One line per row: SKU, quantity, term in months (omit for one-time products). Copy from a
        spreadsheet or type it. Up to 300 lines per order. Nothing is added unless every row is
        valid.
      </p>
      <label htmlFor="paste-rows" className="sr-only">
        Rows to import
      </label>
      <textarea
        id="paste-rows"
        rows={8}
        value={text}
        onChange={(e) => onText(e.target.value)}
        placeholder={"PC-ANL, 120, 12\nHW-GW, 4"}
        className="w-full rounded-lg border border-border bg-card p-3 font-mono text-sm"
      />
      {errors.length ? (
        <ul role="alert" className="max-h-32 overflow-auto text-sm text-danger">
          {errors.slice(0, 20).map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || !text.trim()} onClick={onImport}>
          Import rows
        </Button>
      </div>
    </Dialog>
  );
}
