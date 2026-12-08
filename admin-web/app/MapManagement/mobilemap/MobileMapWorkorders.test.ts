import { describe, expect, it, vi } from "vitest";
import { openAppsInMiniProgram, openWorkordersInMiniProgram, returnToMiniProgram } from "./MobileMapWechat";
import { getProcessedWifiStatus } from "./MobileMapApi";

describe("processed workorder marker statuses", () => {
  it("keeps the concrete opportunity result for map labels", () => {
    expect(getProcessedWifiStatus("qjgl", "已弃降")).toBe("已弃降");
    expect(getProcessedWifiStatus("qjgl", "待处理")).toBe("已弃降");
    expect(getProcessedWifiStatus("ckxs", "已蓄水")).toBe("已蓄水");
    expect(getProcessedWifiStatus("ckxs", "已完成")).toBe("已完结");
  });
});

describe("return from H5 map to apps tab", () => {
  it("switches directly to the native apps tab", async () => {
    const switchTab = vi.fn(options => options.success());
    await openAppsInMiniProgram({ switchTab, redirectTo: vi.fn(), getEnv: callback => callback({ miniprogram: true }) });
    expect(switchTab).toHaveBeenCalledWith(expect.objectContaining({ url: "/pages/app/index" }));
  });
});

describe("open native workorders tab", () => {
  it("switches to the existing workorder tab", async () => {
    const switchTab = vi.fn(options => options.success());
    const redirectTo = vi.fn();
    await openWorkordersInMiniProgram({ switchTab, redirectTo, getEnv: callback => callback({ miniprogram: true }) });
    expect(switchTab).toHaveBeenCalledWith(expect.objectContaining({ url: "/pages/workorder/index" }));
    expect(redirectTo).not.toHaveBeenCalled();
  });
  it("rejects outside the mini program and reports switch failure", async () => {
    const switchTab = vi.fn(options => options.fail());
    const bridge = { switchTab, redirectTo: vi.fn(), getEnv: (callback: (env: { miniprogram: boolean }) => void) => callback({ miniprogram: false }) };
    await expect(openWorkordersInMiniProgram(bridge)).rejects.toThrow("请在微信小程序");
    expect(switchTab).not.toHaveBeenCalled();
    await expect(openWorkordersInMiniProgram({ ...bridge, getEnv: callback => callback({ miniprogram: true }) })).rejects.toThrow("无法打开工单页");
  });
});

describe("return to the persistent native map tab", () => {
  it("switches back without replacing the map WebView page", async () => {
    const switchTab = vi.fn(options => options.success());
    const redirectTo = vi.fn();
    await returnToMiniProgram({ switchTab, redirectTo, getEnv: callback => callback({ miniprogram: true }) });
    expect(switchTab).toHaveBeenCalledWith(expect.objectContaining({ url: "/pages/app/sc/XTZZ/index" }));
    expect(redirectTo).not.toHaveBeenCalled();
  });
});
