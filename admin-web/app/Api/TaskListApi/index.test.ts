import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTaskProgressDetail, visitStatusOf, visitTimeOf } from "./index";

beforeEach(() => {
  vi.stubGlobal("window", { location: { hostname: "127.0.0.1" } });
});

afterEach(() => vi.unstubAllGlobals());

describe("触客时间接口契约", () => {
  it.each([undefined, false, true])("includeTime=%s 使用现有登录请求链并保留响应结构", async (includeTime) => {
    const data = {
      "115427": {
        第一次: includeTime
          ? { visit_status: "不在家（客户长期出差）", visit_time: "2026-09-01T10:12:30+08:00" }
          : "不在家（客户长期出差）",
      },
      "15376": { 第一次: includeTime ? { visit_status: "不在家（荒废）", visit_time: null } : "不在家（荒废）" },
    };
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ code: 200, success: true, data }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchTaskProgressDetail(391, includeTime)).resolves.toEqual(data);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/dev-api/api/sc/system/sc_wifi_tasklist/391/progress${includeTime ? "?include_time=true" : ""}`);
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("include");
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).get("X-CSRF-Token")).toBeNull();
  });

  it("生产域名仍走 Dash 代理", async () => {
    vi.stubGlobal("window", { location: { hostname: "www.example.com" } });
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ code: 200, data: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchTaskProgressDetail(138, true);
    expect(fetchMock.mock.calls[0][0]).toBe("/dash-api/api/sc/system/sc_wifi_tasklist/138/progress?include_time=true");
  });

  it("查询失败不转换成无记录", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 })));
    await expect(fetchTaskProgressDetail(391, true)).rejects.toThrow("HTTP 503");
  });

  it("业务错误保留后端说明", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ success: false, msg: "任务不存在", data: null })));
    await expect(fetchTaskProgressDetail(391, true)).rejects.toThrow("任务不存在");
  });

  it("新旧记录均提取状态，旧记录不补造时间", () => {
    const value = { visit_status: "已完成", visit_time: "2026-09-03T09:05:07+08:00" };
    expect(visitStatusOf(value)).toBe("已完成");
    expect(visitTimeOf(value)).toBe(value.visit_time);
    expect(visitStatusOf("已完成")).toBe("已完成");
    expect(visitTimeOf("已完成")).toBeNull();
    expect(visitTimeOf({ visit_status: "不在家", visit_time: null })).toBeNull();
  });
});
