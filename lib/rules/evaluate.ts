import type {
  Cond,
  ConfigModel,
  EvalResult,
  OptionRef,
  OptionState,
  Selection,
  Violation,
} from "./types";

/**
 * Pure rules evaluator. No I/O, no clock, no randomness.
 *
 * evaluate(model, selection, qty):
 *  1. normalizes the selection (unknown options dropped with a violation, `includes` applied),
 *  2. reports violations of every rule,
 *  3. computes per-option state, including WHY an unselected option is disabled: it is
 *     disabled when selecting it would introduce a new requires / excludes / group-max violation.
 */

const MAX_INCLUDE_PASSES = 8;

export const ref = (attr: string, opt: string): OptionRef => `${attr}:${opt}`;

export function evalCond(c: Cond, selected: ReadonlySet<OptionRef>): boolean {
  if ("opt" in c) return selected.has(c.opt);
  if ("all" in c) return c.all.every((x) => evalCond(x, selected));
  if ("any" in c) return c.any.some((x) => evalCond(x, selected));
  return !evalCond(c.not, selected);
}

/** Option refs mentioned in a condition that are currently selected (for violation context). */
function selectedIn(c: Cond, selected: ReadonlySet<OptionRef>): OptionRef[] {
  if ("opt" in c) return selected.has(c.opt) ? [c.opt] : [];
  if ("all" in c) return c.all.flatMap((x) => selectedIn(x, selected));
  if ("any" in c) return c.any.flatMap((x) => selectedIn(x, selected));
  return [];
}

function buildIndex(model: ConfigModel) {
  const attrs = new Map(model.attributes.map((a) => [a.id, a]));
  const valid = new Set<OptionRef>();
  for (const a of model.attributes) for (const o of a.options) valid.add(ref(a.id, o.id));
  return { attrs, valid };
}

function toRefs(
  model: ConfigModel,
  selection: Selection,
): { refs: Set<OptionRef>; violations: Violation[] } {
  const { attrs, valid } = buildIndex(model);
  const refs = new Set<OptionRef>();
  const violations: Violation[] = [];
  for (const [attrId, value] of Object.entries(selection)) {
    const ids = value === undefined ? [] : Array.isArray(value) ? value : [value];
    const attr = attrs.get(attrId);
    if (!attr) {
      if (ids.length)
        violations.push({
          ruleId: `unknown:${attrId}`,
          kind: "unknown_option",
          message: `Unknown attribute "${attrId}"`,
          options: [],
        });
      continue;
    }
    if (attr.type === "single" && ids.length > 1) {
      violations.push({
        ruleId: `single:${attrId}`,
        kind: "single_only",
        message: `${attr.label} allows only one choice`,
        options: [],
      });
    }
    for (const o of attr.type === "single" ? ids.slice(0, 1) : ids) {
      const r = ref(attrId, o);
      if (valid.has(r)) refs.add(r);
      else
        violations.push({
          ruleId: `unknown:${r}`,
          kind: "unknown_option",
          message: `Unknown option "${r}"`,
          options: [],
        });
    }
  }
  return { refs, violations };
}

function applyIncludes(
  model: ConfigModel,
  base: ReadonlySet<OptionRef>,
): { selected: Set<OptionRef>; included: Set<OptionRef> } {
  const selected = new Set(base);
  for (let pass = 0; pass < MAX_INCLUDE_PASSES; pass++) {
    let changed = false;
    for (const r of model.rules) {
      if (r.type !== "includes" || !evalCond(r.when, selected)) continue;
      for (const o of r.options) {
        if (!selected.has(o)) {
          selected.add(o);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  // Included = every option granted by an `includes` rule whose condition holds in the final state.
  // (Even if the user also picked it: it is free and cannot be removed while the condition holds.)
  const included = new Set<OptionRef>();
  for (const r of model.rules) {
    if (r.type === "includes" && evalCond(r.when, selected))
      for (const o of r.options) included.add(o);
  }
  return { selected, included };
}

function check(model: ConfigModel, selected: ReadonlySet<OptionRef>, qty: number): Violation[] {
  const out: Violation[] = [];
  // Checked again after `includes`: a rule can grant an option in a single-choice attribute that
  // already holds the visitor's pick. No catalog product does this today (a catalog test forbids it).
  for (const attr of model.attributes) {
    if (attr.type !== "single") continue;
    const held = attr.options.map((o) => ref(attr.id, o.id)).filter((r) => selected.has(r));
    if (held.length > 1)
      out.push({
        ruleId: `single:${attr.id}`,
        kind: "single_only",
        message: `${attr.label} allows only one choice`,
        options: held,
      });
  }
  for (const attr of model.attributes) {
    if (!attr.required) continue;
    const any = attr.options.some((o) => selected.has(ref(attr.id, o.id)));
    if (!any)
      out.push({
        ruleId: `required:${attr.id}`,
        kind: "required",
        message: `Select ${attr.label.toLowerCase()}`,
        options: [],
      });
  }
  for (const r of model.rules) {
    switch (r.type) {
      case "requires":
        if (evalCond(r.when, selected) && !evalCond(r.needs, selected)) {
          out.push({
            ruleId: r.id,
            kind: "requires",
            message: r.message,
            options: selectedIn(r.when, selected),
          });
        }
        break;
      case "excludes":
        if (evalCond(r.a, selected) && evalCond(r.b, selected)) {
          out.push({
            ruleId: r.id,
            kind: "excludes",
            message: r.message,
            options: [...selectedIn(r.a, selected), ...selectedIn(r.b, selected)],
          });
        }
        break;
      case "requiredIf": {
        const attr = model.attributes.find((a) => a.id === r.attribute);
        const any = attr?.options.some((o) => selected.has(ref(attr.id, o.id))) ?? false;
        if (evalCond(r.when, selected) && !any) {
          out.push({
            ruleId: r.id,
            kind: "required",
            message: r.message,
            options: selectedIn(r.when, selected),
          });
        }
        break;
      }
      case "qty":
        if (!r.when || evalCond(r.when, selected)) {
          if ((r.min !== undefined && qty < r.min) || (r.max !== undefined && qty > r.max)) {
            out.push({
              ruleId: r.id,
              kind: "qty",
              message: r.message,
              options: r.when ? selectedIn(r.when, selected) : [],
            });
          }
        }
        break;
      case "group": {
        if (r.when && !evalCond(r.when, selected)) break;
        const members = r.options.filter((o) => selected.has(o));
        if (r.max !== undefined && members.length > r.max) {
          out.push({ ruleId: r.id, kind: "group_max", message: r.message, options: members });
        }
        if (r.min !== undefined && members.length < r.min) {
          out.push({ ruleId: r.id, kind: "group_min", message: r.message, options: members });
        }
        break;
      }
      case "includes":
        break;
    }
  }
  return out;
}

const violationKey = (v: Violation) => `${v.ruleId}|${[...v.options].sort().join(",")}`;
const BLOCKING_KINDS = new Set(["requires", "excludes", "group_max", "single_only"]);

export function evaluate(model: ConfigModel, selection: Selection, qty: number): EvalResult {
  const { refs, violations: parseViolations } = toRefs(model, selection);
  const { selected, included } = applyIncludes(model, refs);
  const violations = [...parseViolations, ...check(model, selected, qty)];
  const baseKeys = new Set(violations.map(violationKey));

  const normalized: Record<string, string[]> = {};
  for (const a of model.attributes) {
    normalized[a.id] = a.options.filter((o) => selected.has(ref(a.id, o.id))).map((o) => o.id);
  }

  const optionState: Record<OptionRef, OptionState> = {};
  for (const attr of model.attributes) {
    for (const opt of attr.options) {
      const r = ref(attr.id, opt.id);
      const isSel = selected.has(r);
      const isIncl = included.has(r);
      const reasons: string[] = [];
      let disabled = false;

      if (isIncl) {
        disabled = true;
        const rule = model.rules.find(
          (x) => x.type === "includes" && x.options.includes(r) && evalCond(x.when, selected),
        );
        reasons.push(
          rule && rule.type === "includes" ? rule.label : "Included with your selection",
        );
      } else if (isSel) {
        for (const v of violations) if (v.options.includes(r)) reasons.push(v.message);
      } else {
        // Hypothetical: pick this option (replacing the attribute's current choice if single).
        const hyp = new Set(refs);
        if (attr.type === "single") for (const o of attr.options) hyp.delete(ref(attr.id, o.id));
        hyp.add(r);
        const { selected: hypSel } = applyIncludes(model, hyp);
        const fresh = check(model, hypSel, qty).filter((v) => !baseKeys.has(violationKey(v)));
        const blockers = fresh.filter((v) => BLOCKING_KINDS.has(v.kind));
        if (blockers.length) {
          disabled = true;
          for (const v of blockers) if (!reasons.includes(v.message)) reasons.push(v.message);
        }
      }
      optionState[r] = { ref: r, selected: isSel, included: isIncl, disabled, reasons };
    }
  }

  return { valid: violations.length === 0, normalized, violations, optionState };
}

export interface PricedOption {
  ref: OptionRef;
  label: string;
  attributeLabel: string;
  mode: "per_unit" | "flat";
  /** Annual amount in USD minor units; 0 when waived by an `includes` rule. */
  amountMinor: number;
  costMinor: number;
  waived: boolean;
}

/** Selected options that carry a price, in model order. Included options are waived (amount 0). */
export function pricedOptions(model: ConfigModel, result: EvalResult): PricedOption[] {
  const out: PricedOption[] = [];
  for (const attr of model.attributes) {
    for (const opt of attr.options) {
      const r = ref(attr.id, opt.id);
      const st = result.optionState[r];
      if (!st?.selected || !opt.price) continue;
      const waived = st.included;
      // Zero-price options add noise to the trace; waived ones stay so the "included" story is visible.
      if (opt.price.amountMinor === 0 && !waived) continue;
      out.push({
        ref: r,
        label: opt.label,
        attributeLabel: attr.label,
        mode: opt.price.mode,
        amountMinor: waived ? 0 : opt.price.amountMinor,
        costMinor: opt.cost?.amountMinor ?? 0,
        waived,
      });
    }
  }
  return out;
}
