"use client";

import { create } from "zustand";
import * as ops from "./ops";
import { OpError } from "./ops";
import { SAMPLE_FOCUS_ID, sampleTree } from "./sample";
import { SOURCED_FOCUS_ID, sourcedSampleTree } from "./sample-sourced";
import { clearAllStoredData, loadTree, saveTree } from "./storage";
import { emptyTree, type TreeData } from "./types";
import type { ViewMode } from "./layout";

const HISTORY = 30;

/** One step of undo or redo history: the tree before (or after) a change, and what the change was. */
export interface Step {
  tree: TreeData;
  label: string;
}

/** The latest change, undo or redo, for the toast that offers to reverse it. */
export interface LastChange {
  label: string;
  state: "done" | "undone" | "redone";
  /** Changes each time, so the same label twice still shows a fresh toast. */
  seq: number;
}

let seq = 0;
const change = (label: string, state: LastChange["state"]): LastChange => ({
  label,
  state,
  seq: ++seq,
});

interface FamilyState {
  status: "loading" | "ready";
  persistent: boolean;
  tree: TreeData;
  history: Step[];
  future: Step[];
  lastChange: LastChange | null;
  focusId: string | null;
  selectedId: string | null;
  mode: ViewMode;
  collapsed: string[];
  notice: { kind: "info" | "error"; text: string } | null;

  init: () => Promise<void>;
  /**
   * Apply a pure tree operation. Errors become a visible notice, never a crash. Returns true on
   * success. `label` says what changed ("Added Kit Larkspur as a child of Pell Quillfeather"); a
   * labelled change offers Undo in a toast.
   */
  apply: (fn: (t: TreeData) => TreeData, opts?: { focus?: string; label?: string }) => boolean;
  addPersonAndSelect: (draft?: Parameters<typeof ops.addPerson>[1]) => string | null;
  replaceTree: (tree: TreeData, focusId?: string | null, label?: string) => void;
  undo: () => void;
  redo: () => void;
  dismissChange: () => void;
  setFocus: (id: string | null) => void;
  select: (id: string | null) => void;
  setMode: (m: ViewMode) => void;
  toggleCollapsed: (id: string) => void;
  setCollapsed: (ids: string[]) => void;
  loadSample: (kind?: "large" | "sourced") => void;
  startEmpty: () => void;
  clearEverything: () => Promise<void>;
  setNotice: (n: FamilyState["notice"]) => void;
}

const firstPerson = (t: TreeData) => Object.keys(t.people)[0] ?? null;

export const useFamily = create<FamilyState>((set, get) => ({
  status: "loading",
  persistent: true,
  // Start from the sample so the server-rendered page matches what a first-time visitor sees (no layout
  // shift when the saved tree is loaded). A returning visitor's own tree replaces it right after hydration.
  tree: sampleTree(),
  history: [],
  future: [],
  lastChange: null,
  focusId: SAMPLE_FOCUS_ID,
  selectedId: null,
  mode: "family",
  collapsed: [],
  notice: null,

  init: async () => {
    if (get().status === "ready") return;
    const before = get().tree;
    const { tree, persistent } = await loadTree();
    if (get().tree !== before) {
      // The visitor changed the tree while it loaded (Start empty, a sample, an import): keep their
      // change rather than replacing it with the stored tree, and save it now, since nothing is saved
      // while loading.
      set({ status: "ready", persistent });
      schedulePersist();
      return;
    }
    const t = tree ?? sampleTree();
    set({
      status: "ready",
      persistent,
      tree: t,
      focusId: t.people[SAMPLE_FOCUS_ID] ? SAMPLE_FOCUS_ID : firstPerson(t),
    });
  },

  apply: (fn, opts) => {
    const before = get().tree;
    try {
      const next = fn(before);
      const label = opts?.label ?? "Change";
      set((s) => ({
        tree: next,
        history: [...s.history, { tree: before, label }].slice(-HISTORY),
        future: [],
        lastChange: opts?.label ? change(opts.label, "done") : null,
        notice: null,
        focusId:
          opts?.focus ?? (s.focusId && next.people[s.focusId] ? s.focusId : firstPerson(next)),
        selectedId: s.selectedId && next.people[s.selectedId] ? s.selectedId : null,
      }));
      return true;
    } catch (e) {
      set({
        notice: {
          kind: "error",
          text: e instanceof OpError ? e.message : "That change could not be applied.",
        },
      });
      return false;
    }
  },

  addPersonAndSelect: (draft) => {
    let id: string | null = null;
    const ok = get().apply(
      (t) => {
        const r = ops.addPerson(t, draft);
        id = r.id;
        return r.tree;
      },
      { label: "Added a person" },
    );
    if (ok && id) set((s) => ({ selectedId: id, focusId: s.focusId ?? id }));
    return ok ? id : null;
  },

  replaceTree: (tree, focusId, label = "Replaced the tree") => {
    set((s) => ({
      tree,
      history: [...s.history, { tree: s.tree, label }].slice(-HISTORY),
      future: [],
      lastChange: change(label, "done"),
      collapsed: [],
      selectedId: null,
      focusId: focusId ?? firstPerson(tree),
      notice: null,
    }));
  },

  undo: () =>
    set((s) => {
      const step = s.history[s.history.length - 1];
      if (!step) return s;
      const prev = step.tree;
      return {
        tree: prev,
        history: s.history.slice(0, -1),
        future: [...s.future, { tree: s.tree, label: step.label }].slice(-HISTORY),
        lastChange: change(step.label, "undone"),
        focusId: s.focusId && prev.people[s.focusId] ? s.focusId : firstPerson(prev),
        selectedId: s.selectedId && prev.people[s.selectedId] ? s.selectedId : null,
        notice: null,
      };
    }),

  redo: () =>
    set((s) => {
      const step = s.future[s.future.length - 1];
      if (!step) return s;
      const next = step.tree;
      return {
        tree: next,
        future: s.future.slice(0, -1),
        history: [...s.history, { tree: s.tree, label: step.label }].slice(-HISTORY),
        lastChange: change(step.label, "redone"),
        focusId: s.focusId && next.people[s.focusId] ? s.focusId : firstPerson(next),
        selectedId: s.selectedId && next.people[s.selectedId] ? s.selectedId : null,
        notice: null,
      };
    }),

  dismissChange: () => set({ lastChange: null }),

  setFocus: (id) => set({ focusId: id, selectedId: id }),
  select: (id) => set({ selectedId: id }),
  setMode: (mode) => set({ mode }),
  toggleCollapsed: (id) =>
    set((s) => ({
      collapsed: s.collapsed.includes(id)
        ? s.collapsed.filter((x) => x !== id)
        : [...s.collapsed, id],
    })),

  setCollapsed: (collapsed) => set({ collapsed }),

  loadSample: (kind = "large") =>
    kind === "sourced"
      ? get().replaceTree(sourcedSampleTree(), SOURCED_FOCUS_ID, "Loaded the sourced sample")
      : get().replaceTree(sampleTree(), SAMPLE_FOCUS_ID, "Loaded the sample family"),
  startEmpty: () => get().replaceTree(emptyTree(), null, "Started an empty tree"),

  clearEverything: async () => {
    if (persistTimer) clearTimeout(persistTimer);
    suspendPersist = true;
    await clearAllStoredData();
    set({
      tree: emptyTree(),
      history: [],
      future: [],
      lastChange: null,
      focusId: null,
      selectedId: null,
      collapsed: [],
      mode: "family",
      notice: { kind: "info", text: "All your data was deleted from this browser." },
    });
    suspendPersist = false;
  },

  setNotice: (notice) => set({ notice }),
}));

/* Debounced save of the tree to IndexedDB. Only the tree is stored; view state is not. */
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let suspendPersist = false;
let lastSaved: TreeData | null = null;

function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(async () => {
    const tree = useFamily.getState().tree;
    const ok = await saveTree(tree);
    lastSaved = tree;
    if (!ok && useFamily.getState().persistent) useFamily.setState({ persistent: false });
  }, 300);
}

if (typeof window !== "undefined") {
  useFamily.subscribe((s, prev) => {
    if (s.status !== "ready" || suspendPersist) return;
    if (s.tree === prev.tree || s.tree === lastSaved) return;
    schedulePersist();
  });
}
