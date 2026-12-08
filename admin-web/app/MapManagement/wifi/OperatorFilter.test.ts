import { describe, expect, it } from "vitest";
import {
  C_ENDPOINT_QUALITY_OPTIONS,
  ENDPOINT_QUALITY_OPTIONS,
  getAllEndpointQualityKeys,
  getDefaultCEndpointQualityKeys,
  getDefaultEndpointQualityKeys,
  getDefaultOperatorKeys,
  isPointFilterAvailable,
  OPERATOR_OPTIONS,
  toggleFilterKey,
} from "./OperatorFilter";

describe("operator filter icons", () => {
  it("使用地图正常点位当前的真实运营商图标", () => {
    expect(OPERATOR_OPTIONS).toEqual([
      {
        key: "联通",
        label: "B",
        icon: "/svg/map/LT/LT_completed.svg",
      },
      {
        key: "电信",
        label: "A",
        icon: "/svg/map/DX/DX_completed.svg",
      },
    ]);
  });
});

describe("endpoint quality filter options", () => {
  it("C端仅展示差、无问题，WiFi 覆盖仍展示差、良、优", () => {
    expect(C_ENDPOINT_QUALITY_OPTIONS).toEqual([
      { key: "poor", label: "差", tone: "danger" },
      { key: "no_issue", label: "无问题", tone: "normal" },
    ]);
    expect(ENDPOINT_QUALITY_OPTIONS).toEqual([
      { key: "poor", label: "差", tone: "danger" },
      { key: "good", label: "良", tone: "warning" },
      { key: "excellent", label: "优", tone: "normal" },
    ]);
  });

  it("默认允许 A/B 运营商，其他条件仅开启 WiFi 覆盖差", () => {
    expect([...getDefaultOperatorKeys()]).toEqual(["联通", "电信"]);
    expect([...getDefaultCEndpointQualityKeys()]).toEqual([]);
    expect([...getDefaultEndpointQualityKeys()]).toEqual(["poor"]);
    expect([...getAllEndpointQualityKeys()]).toEqual(["poor", "good", "excellent"]);
  });

  it("允许关闭分组中的最后一个开关", () => {
    expect(toggleFilterKey(new Set(["poor"]), "poor")).toEqual(new Set());
    expect(toggleFilterKey(new Set<string>(), "poor")).toEqual(new Set(["poor"]));
  });

  it("只有确认了服务中心后点位筛选才可用", () => {
    expect(isPointFilterAvailable(new Set())).toBe(false);
    expect(isPointFilterAvailable(new Set(["甲服务中心"]))).toBe(true);
  });
});
