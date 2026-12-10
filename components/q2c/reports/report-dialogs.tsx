"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { COMPONENT_TYPES, type ComponentType, type ReportDef } from "@/lib/reports/types";

export function SaveAsDialog({
  open,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  initial: string;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Dialog open={open} onClose={onClose} title="Save report as">
      <Field id="sa-name" label="Report name">
        {(p) => (
          <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!name.trim()} onClick={() => onSave(name.trim())}>
          Save report
        </Button>
      </div>
    </Dialog>
  );
}

interface DashItem {
  id: string;
  standard: boolean;
  name: string;
}

export function PinDialog({
  open,
  reportId,
  def,
  onClose,
}: {
  open: boolean;
  reportId: string;
  def: ReportDef;
  onClose: () => void;
}) {
  const [dashes, setDashes] = useState<DashItem[]>([]);
  const [target, setTarget] = useState("new");
  const grouped = def.format !== "tabular" && def.groups.length > 0;
  const [type, setType] = useState<ComponentType>(
    grouped ? (def.chart.type === "none" ? "bar" : (def.chart.type as ComponentType)) : "metric",
  );
  const [measure, setMeasure] = useState(0);
  const [msg, setMsg] = useState<{ id: string; text: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let off = false;
    apiFetch<{ data: DashItem[] }>("/api/v1/dashboards")
      .then((r) => !off && setDashes(r.data.filter((d) => !d.standard)))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [open]);

  async function pin() {
    setErr(null);
    const comp = {
      id: `c${Date.now().toString(36)}`,
      title: def.name.slice(0, 60),
      reportId,
      type,
      measure,
      width: (type === "metric" || type === "gauge" ? 1 : 2) as 1 | 2,
      goal: type === "gauge" ? 100 : null,
    };
    try {
      if (target === "new") {
        const made = await apiFetch<{ id: string }>("/api/v1/dashboards", {
          method: "POST",
          body: {
            name: "My dashboard",
            description: "",
            filters: ["industry"],
            components: [comp],
          },
        });
        setMsg({ id: made.id, text: "Added to a new dashboard." });
      } else {
        const cur = await apiFetch<{ components: unknown[] }>(`/api/v1/dashboards/${target}`);
        await apiFetch(`/api/v1/dashboards/${target}`, {
          method: "PATCH",
          body: { components: [...cur.components, comp] },
        });
        setMsg({ id: target, text: "Added to the dashboard." });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not add it");
    }
  }
  const types: ComponentType[] = grouped
    ? ["metric", "gauge", "bar", "column", "line", "donut", "funnel", "table"]
    : ["metric", "gauge", "table"];
  return (
    <Dialog open={open} onClose={onClose} title="Add to dashboard">
      {msg ? (
        <p role="status">
          {msg.text}{" "}
          <Link className="text-link underline" href={`/quote-to-cash?d=${msg.id}`}>
            Open the dashboard
          </Link>
        </p>
      ) : (
        <div className="grid gap-3">
          <Field id="pin-dash" label="Dashboard">
            {(p) => (
              <Select {...p} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="new">A new dashboard</option>
                {dashes.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field id="pin-type" label="Show as">
            {(p) => (
              <Select
                {...p}
                value={type}
                onChange={(e) => setType(e.target.value as ComponentType)}
              >
                {types.map((t) => (
                  <option key={t} value={t}>
                    {COMPONENT_TYPES[t]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {def.measures.length > 1 ? (
            <Field id="pin-measure" label="Measure">
              {(p) => (
                <Select {...p} value={measure} onChange={(e) => setMeasure(Number(e.target.value))}>
                  {def.measures.map((_, i) => (
                    <option key={i} value={i}>
                      Measure {i + 1}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          {err ? (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void pin()}>Add component</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
