import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeData } from "@/lib/family/types";

/**
 * The Family Tree loads the saved tree from IndexedDB after the page appears. A change made in that
 * window (Start empty, a sample, an import) was replaced when the load finished.
 */
let release: (v: { tree: TreeData | null; persistent: boolean }) => void = () => {};
const saveTree = vi.fn(async () => true);
vi.mock("@/lib/family/storage", () => ({
  loadTree: () => new Promise((r) => (release = r)),
  saveTree,
  clearAllStoredData: async () => {},
}));

beforeEach(() => {
  vi.resetModules();
  saveTree.mockClear();
});

const load = async () => (await import("@/lib/family/store")).useFamily;

describe("Family Tree initial load", () => {
  it("shows the stored tree when nothing changed while it loaded", async () => {
    const useFamily = await load();
    const stored = { ...useFamily.getState().tree, people: {} } as TreeData;
    const done = useFamily.getState().init();
    release({ tree: stored, persistent: true });
    await done;
    expect(useFamily.getState().status).toBe("ready");
    expect(useFamily.getState().tree).toBe(stored);
    expect(saveTree).not.toHaveBeenCalled();
  });

  it("keeps and saves a change made while it loaded", async () => {
    vi.useFakeTimers();
    try {
      const useFamily = await load();
      const sampleCount = Object.keys(useFamily.getState().tree.people).length;
      expect(sampleCount).toBeGreaterThan(0);
      const done = useFamily.getState().init();
      useFamily.getState().startEmpty();
      const mine = useFamily.getState().tree;
      release({ tree: null, persistent: true }); // a first visit: no stored tree, the sample would load
      await done;
      expect(useFamily.getState().status).toBe("ready");
      expect(useFamily.getState().tree).toBe(mine);
      expect(Object.keys(useFamily.getState().tree.people)).toHaveLength(0);
      await vi.runAllTimersAsync();
      expect(saveTree).toHaveBeenCalledWith(mine);
    } finally {
      vi.useRealTimers();
    }
  });
});
