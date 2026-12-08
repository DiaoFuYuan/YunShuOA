import { describe, expect, it } from "vitest";
import { isMapWorkbenchActive } from "./MapWorkspaceLifecycle";

describe("map workspace lifecycle", () => {
  it("does not mount the desktop map while the catalog is visible", () => {
    expect(isMapWorkbenchActive(null, false, null)).toBe(false);
    expect(isMapWorkbenchActive("map-pengxi", false, null)).toBe(false);
  });

  it("mounts the desktop map only after a district is opened", () => {
    expect(isMapWorkbenchActive("map-pengxi", false, "蓬溪县")).toBe(true);
  });

  it("keeps the mobile route controlled by its explicit map id", () => {
    expect(isMapWorkbenchActive("map-pengxi", true, undefined)).toBe(true);
    expect(isMapWorkbenchActive(null, true, undefined)).toBe(false);
  });
});
