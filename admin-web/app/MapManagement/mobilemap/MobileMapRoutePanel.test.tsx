import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MobileMapRoutePanel } from "./MobileMapRoutePanel";

const point = { id: 1, wifi_mac: "AA", wifi_operator: "电信", longitude: 105.6, latitude: 30.5, taskName: "任务区" };
const route = (resultOpen: boolean) => ({
  stage: "result", saved: true, resultOpen, selected: [point], mode: "driving",
  result: { mode: "driving", points: [point], legs: [], distance: 1000, time: 600 },
  error: "", toggleResult: vi.fn(), exit: vi.fn(), saveRoute: vi.fn(), edit: vi.fn(),
}) as any;

describe("saved route compact toggle", () => {
  it("shows the route button and hides saved details after collapsing", () => {
    const markup = renderToStaticMarkup(createElement(MobileMapRoutePanel, { route: route(false) }));
    expect(markup).toContain("打开路线信息");
    expect(markup).toContain(">路线<");
    expect(markup).not.toContain("路线规划结果");
  });

  it("keeps the same button available while saved details are open", () => {
    const markup = renderToStaticMarkup(createElement(MobileMapRoutePanel, { route: route(true) }));
    expect(markup).toContain("收起路线信息");
    expect(markup).toContain("路线规划结果");
    expect(markup).toContain("结束");
  });
});
