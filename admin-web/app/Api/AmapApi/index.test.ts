import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  load: vi.fn(),
  get: vi.fn(),
}));

vi.mock("../../MapManagement/core/AmapSdk", () => ({
  loadAmapSdk: sdk.load,
  getAmapGlobal: sdk.get,
}));

import { fetchAmapDistrictBoundary, resetAmapServiceStateForTests } from "./index";

const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  sdk.load.mockReset();
  sdk.get.mockReset();
  sdk.load.mockResolvedValue(undefined);
  resetAmapServiceStateForTests();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
});

afterEach(() => {
  vi.useRealTimers();
  if (originalLocalStorageDescriptor) {
    Object.defineProperty(globalThis, "localStorage", originalLocalStorageDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

describe("AmapApi resilience", () => {
  it("行政区服务无回调时会超时并自动重试", async () => {
    vi.useFakeTimers();
    let searchCount = 0;
    sdk.get.mockReturnValue({
      DistrictSearch: class {
        search(_adcode: string, callback: (status: string, result: unknown) => void) {
          searchCount += 1;
          if (searchCount === 2) callback("complete", createDistrictResult());
        }
      },
    });

    const boundary = fetchAmapDistrictBoundary("510903");
    await vi.advanceTimersByTimeAsync(8_300);

    await expect(boundary).resolves.toMatchObject({ id: "510903", name: "船山区" });
    expect(searchCount).toBe(2);
  });

  it("行政区边界成功后复用缓存，不重复请求服务", async () => {
    let searchCount = 0;
    sdk.get.mockReturnValue({
      DistrictSearch: class {
        search(_adcode: string, callback: (status: string, result: unknown) => void) {
          searchCount += 1;
          callback("complete", createDistrictResult());
        }
      },
    });

    const first = await fetchAmapDistrictBoundary("510903");
    const second = await fetchAmapDistrictBoundary("510903");

    expect(second).toEqual(first);
    expect(searchCount).toBe(1);
  });

  it("服务持续超时时会回退到过期的本地边界缓存", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    let searchCount = 0;
    sdk.get.mockReturnValue({
      DistrictSearch: class {
        search(_adcode: string, callback: (status: string, result: unknown) => void) {
          searchCount += 1;
          if (searchCount === 1) callback("complete", createDistrictResult());
        }
      },
    });

    await fetchAmapDistrictBoundary("510903");
    resetAmapServiceStateForTests();
    vi.setSystemTime(new Date("2026-02-15T00:00:00Z"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const fallback = fetchAmapDistrictBoundary("510903");
    await vi.advanceTimersByTimeAsync(16_300);

    await expect(fallback).resolves.toMatchObject({ id: "510903", name: "船山区" });
    expect(searchCount).toBe(3);
    expect(warning).toHaveBeenCalledWith(
      "高德行政区边界请求失败，已使用本地缓存",
      expect.any(Error),
    );
    warning.mockRestore();
  });
});

function createDistrictResult() {
  return {
    districtList: [{
      adcode: "510903",
      name: "船山区",
      center: [105.5927, 30.5329],
      boundaries: [[
        [105.5, 30.5],
        [105.7, 30.5],
        [105.6, 30.7],
      ]],
    }],
  };
}

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value)),
  };
}
