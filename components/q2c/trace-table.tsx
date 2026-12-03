import { formatBps, formatMoney, type Currency } from "@/lib/money";
import type { ScheduleRow, TraceStep } from "@/lib/pricing/types";
import { cn } from "@/lib/utils";

export function TraceTable({
  steps,
  currency,
  showMargin,
}: {
  steps: TraceStep[];
  currency: Currency;
  showMargin: boolean;
}) {
  return (
    <div
      className="relative overflow-x-auto"
      role="region"
      aria-label="Price trace, scrollable"
      tabIndex={0}
    >
      <table className="w-full min-w-[40rem] border-collapse text-sm">
        <caption className="sr-only">Price trace: every adjustment with its reason</caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className="py-2 pr-3 font-semibold">
              Step
            </th>
            <th scope="col" className="py-2 pr-3 font-semibold">
              Why
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">
              Change
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">
              Running
            </th>
            {showMargin ? (
              <th scope="col" className="py-2 text-right font-semibold">
                Margin
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr
              key={s.id}
              className={cn(
                "border-b border-border align-top",
                s.kind === "net" && "bg-muted font-semibold",
              )}
            >
              <th scope="row" className="py-2 pr-3 text-left font-medium">
                {s.label}
                {!s.applied && s.kind !== "net" ? (
                  <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                    Not applied
                  </span>
                ) : null}
              </th>
              <td className="py-2 pr-3 text-muted-foreground">{s.reason}</td>
              <td
                className={cn(
                  "py-2 pr-3 text-right tabular-nums",
                  s.deltaMinor < 0 && "text-danger",
                  s.deltaMinor > 0 && s.kind !== "list" && "text-success",
                )}
              >
                {s.kind === "net" || (s.deltaMinor === 0 && !s.applied)
                  ? ""
                  : `${s.deltaMinor > 0 && s.kind !== "list" ? "+" : ""}${formatMoney(s.deltaMinor, currency)}`}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">
                {formatMoney(s.runningMinor, currency)}
              </td>
              {showMargin ? (
                <td className="py-2 text-right tabular-nums">{formatBps(s.marginBps)}</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ScheduleTable({
  schedule,
  currency,
  caption,
}: {
  schedule: ScheduleRow[];
  currency: Currency;
  caption: string;
}) {
  return (
    <div
      className="relative overflow-x-auto"
      role="region"
      aria-label={`${caption}, scrollable`}
      tabIndex={0}
    >
      <table className="w-full min-w-[32rem] border-collapse text-sm">
        <caption className="mb-2 text-left text-sm font-semibold">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className="py-2 pr-3 font-semibold">
              Year
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">
              Quantity
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">
              Unit list price
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">
              List
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              Net
            </th>
          </tr>
        </thead>
        <tbody>
          {schedule.map((r) => (
            <tr key={r.year} className="border-b border-border">
              <th scope="row" className="py-2 pr-3 text-left font-medium">
                {r.year}
                {r.capped ? (
                  <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs font-normal text-warning">
                    Cap applied
                  </span>
                ) : null}
              </th>
              <td className="py-2 pr-3 text-right tabular-nums">{r.qty}</td>
              <td className="py-2 pr-3 text-right tabular-nums">
                {formatMoney(r.unitListMinor, currency)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">
                {formatMoney(r.listMinor, currency)}
              </td>
              <td className="py-2 text-right tabular-nums">{formatMoney(r.netMinor, currency)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className="py-2 pr-3 text-left">
              Total
            </th>
            <td />
            <td />
            <td className="py-2 pr-3 text-right tabular-nums">
              {formatMoney(
                schedule.reduce((a, r) => a + r.listMinor, 0),
                currency,
              )}
            </td>
            <td className="py-2 text-right tabular-nums">
              {formatMoney(
                schedule.reduce((a, r) => a + r.netMinor, 0),
                currency,
              )}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
