import { afterEach, describe, expect, it, vi } from "vitest";
import { WifiViewportLayers } from "./WifiViewportLayers";
import type { WifiMarkerRow } from "./WifiMarkers";
const state = vi.hoisted(() => ({ created: [] as any[], pause: null as null | (() => Promise<void>) }));
vi.mock("./WifiMarkerRenderer", () => ({
  addWifiMassMarkers: async (_map: unknown, rows: WifiMarkerRow[], layers: any[]) => {
    const layer = { rows, destroy: vi.fn(), setVisible: vi.fn() };
    layers.push(layer); state.created.push(layer);
    await state.pause?.();
  },
  clearWifiMassMarkerLayers: (layers: any[]) => { for (const layer of layers) layer.destroy(); layers.length = 0; },
}));
const rows = [{ id: 1 }, { id: 2 }] as WifiMarkerRow[];
const map = {} as MapEngine.Map;
const groups = [{ key: "a", revision: 1, indices: [0] }, { key: "b", revision: 2, indices: [1] }];
afterEach(() => { state.created = []; state.pause = null; });
describe("incremental map layers", () => {
  it("reuses unaffected buckets on refresh and releases offscreen buckets", async () => {
    const layers = new WifiViewportLayers();
    await layers.update(map, rows, groups, vi.fn(), () => true);
    const [first, second] = state.created;
    await layers.update(map, rows, [groups[0], { ...groups[1], revision: 3 }], vi.fn(), () => true);
    expect(state.created).toHaveLength(3);
    expect(first.destroy).not.toHaveBeenCalled(); expect(second.destroy).toHaveBeenCalledOnce();
    await layers.update(map, rows, [groups[0]], vi.fn(), () => true);
    expect(state.created[2].destroy).toHaveBeenCalledOnce();
    layers.destroy(); expect(first.destroy).toHaveBeenCalledOnce();
  });
  it("discards a stale render without replacing the visible layer", async () => {
    const layers = new WifiViewportLayers();
    await layers.update(map, rows, [groups[0]], vi.fn(), () => true);
    let current = true;
    state.pause = async () => { current = false; };
    await layers.update(map, rows, [{ ...groups[0], revision: 9 }], vi.fn(), () => current);
    expect(state.created[0].destroy).not.toHaveBeenCalled();
    expect(state.created[1].destroy).toHaveBeenCalledOnce();
    layers.destroy();
  });
  it("clears icons for an empty filter result", async () => {
    const layers = new WifiViewportLayers();
    await layers.update(map, rows, groups, vi.fn(), () => true);
    await layers.update(map, [], [], vi.fn(), () => true);
    for (const layer of state.created) expect(layer.destroy).toHaveBeenCalledOnce();
  });
});
