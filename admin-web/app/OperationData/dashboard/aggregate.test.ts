import { describe, expect, it } from "vitest";
import {
  buildDispatchComposition,
  buildNonScenarioRows,
  buildNonScenarioTypeTrend,
  districtLabelOf,
  filterByDistrictKey,
  filterNonScenarioByOrderType,
  getCityTotal,
  groupNonScenarioByDistrict,
  mergeNonScenarioDailyTotals,
  parseBranchName,
  pickDistrictRows,
  sumNonScenarioTotals,
  sumScenarioMetrics,
  toRate,
} from "./aggregate";
import type { ScDatasummaryYwRow } from "../../Api/ScDatasummaryYwApi";
import type {
  NonScenarioBranchRow,
  NonScenarioDailyRow,
} from "../../Api/ScOperationStatsApi";

function makeDistrictRow(
  district: string,
  overrides: Partial<ScDatasummaryYwRow> = {},
): ScDatasummaryYwRow {
  return {
    id: 1,
    district,
    dispatch_count: 0,
    dispatch_a_count: 0,
    dispatch_a_poor_count: 0,
    dispatch_b_count: 0,
    dispatch_b_poor_count: 0,
    checkin_count: 0,
    storage_count: 0,
    abandon_count: 0,
    onsite_done_count: 0,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("运营数据看板聚合", () => {
  it("默认口径排除「全市」行，避免重复计算", () => {
    const rows = [
      makeDistrictRow("射洪县", { dispatch_count: 10, storage_count: 3 }),
      makeDistrictRow("安居区", { dispatch_count: 5, storage_count: 2 }),
      makeDistrictRow("全市", { dispatch_count: 15, storage_count: 5 }),
    ];
    const totals = sumScenarioMetrics(rows);
    expect(totals.dispatch_count).toBe(15);
    expect(totals.storage_count).toBe(5);
  });

  it("getCityTotal 优先取「全市」行，缺少时回退求和", () => {
    const withTotal = [
      makeDistrictRow("射洪县", { dispatch_count: 10 }),
      makeDistrictRow("全市", { dispatch_count: 10 }),
    ];
    expect(getCityTotal(withTotal).dispatch_count).toBe(10);

    const withoutTotal = [makeDistrictRow("射洪县", { dispatch_count: 10 })];
    expect(getCityTotal(withoutTotal).dispatch_count).toBe(10);
  });

  it("派单构成按质差拆分为四类且不出现负数", () => {
    const composition = buildDispatchComposition({
      dispatch_count: 30,
      dispatch_a_count: 10,
      dispatch_a_poor_count: 4,
      dispatch_b_count: 8,
      dispatch_b_poor_count: 9,
      checkin_count: 0,
      storage_count: 0,
      abandon_count: 0,
      onsite_done_count: 0,
    });
    expect(composition).toEqual([
      { name: "A类·非质差", value: 6 },
      { name: "A类·质差", value: 4 },
      { name: "B类·非质差", value: 0 },
      { name: "B类·质差", value: 9 },
    ]);
  });

  it("toRate 在分母为 0 时返回 0，保留一位小数", () => {
    expect(toRate(3, 0)).toBe(0);
    expect(toRate(1, 3)).toBe(33.3);
  });

  it("parseBranchName 解析区县与服务中心", () => {
    expect(
      parseBranchName("遂宁分公司 / 射洪分公司 / 市场部 / 平安服务中心"),
    ).toEqual({ district: "射洪县", serviceCenter: "平安服务中心" });

    expect(parseBranchName("")).toEqual({
      district: "未归属",
      serviceCenter: "未归属",
    });
  });

  it("非场景化行按区县汇总上传与审核结果", () => {
    const rows: NonScenarioBranchRow[] = [
      {
        order_type: "ckxs",
        branch_name: "遂宁分公司 / 船山分公司 / 市场部 / 介福服务中心",
        upload_count: 10,
        success_count: 8,
        fail_count: 2,
        pending_count: 0,
        audit_count: 0,
        latest_time: null,
      },
      {
        order_type: "ckxs",
        branch_name: "遂宁分公司 / 船山分公司 / 市场部 / 凯旋服务中心",
        upload_count: 5,
        success_count: 4,
        fail_count: 1,
        pending_count: 0,
        audit_count: 0,
        latest_time: null,
      },
      {
        order_type: "qjgl",
        branch_name: "遂宁分公司 / 大英分公司 / 市场部 / 盐井东服务中心",
        upload_count: 3,
        success_count: 3,
        fail_count: 0,
        pending_count: 0,
        audit_count: 0,
        latest_time: null,
      },
    ];

    const aggregated = groupNonScenarioByDistrict(buildNonScenarioRows(rows));
    expect(aggregated).toEqual([
      { district: "船山区", upload: 15, success: 12, fail: 3, audit: 0 },
      { district: "大英县", upload: 3, success: 3, fail: 0, audit: 0 },
    ]);
  });

  it("区县短名映射与过滤", () => {
    expect(districtLabelOf("射洪")).toBe("射洪县");
    expect(districtLabelOf("未知")).toBe("未知");

    const rows = [
      makeDistrictRow("射洪县"),
      makeDistrictRow("安居区"),
      makeDistrictRow("全市"),
    ];
    expect(filterByDistrictKey(rows, "射洪").map((row) => row.district)).toEqual([
      "射洪县",
    ]);
    expect(pickDistrictRows(rows).map((row) => row.district)).toEqual([
      "射洪县",
      "安居区",
    ]);
  });
});

describe("非场景化：合计拆分为蓄水与弃降", () => {
  const rows: NonScenarioBranchRow[] = [
    {
      order_type: "ckxs",
      branch_name: "遂宁分公司 / 射洪分公司 / 市场部 / 平安服务中心",
      upload_count: 100,
      success_count: 80,
      fail_count: 15,
      pending_count: 0,
      audit_count: 5,
      latest_time: null,
    },
    {
      order_type: "ckxs",
      branch_name: "遂宁分公司 / 船山分公司 / 市场部 / 介福服务中心",
      upload_count: 40,
      success_count: 35,
      fail_count: 5,
      pending_count: 0,
      audit_count: 0,
      latest_time: null,
    },
    {
      order_type: "qjgl",
      branch_name: "遂宁分公司 / 大英分公司 / 市场部 / 盐井东服务中心",
      upload_count: 30,
      success_count: 20,
      fail_count: 8,
      pending_count: 0,
      audit_count: 2,
      latest_time: null,
    },
  ];

  it("合计 = 蓄水 + 弃降，且两类可分别汇总", () => {
    const aggregated = buildNonScenarioRows(rows);

    expect(sumNonScenarioTotals(aggregated)).toEqual({
      upload: 170,
      success: 135,
      fail: 28,
      audit: 7,
      pending: 0,
    });

    const storage = filterNonScenarioByOrderType(aggregated, "ckxs");
    const abandon = filterNonScenarioByOrderType(aggregated, "qjgl");

    expect(sumNonScenarioTotals(storage).upload).toBe(140);
    expect(sumNonScenarioTotals(abandon).upload).toBe(30);
    expect(sumNonScenarioTotals(storage).upload + sumNonScenarioTotals(abandon).upload)
      .toBe(170);
  });

  it("all 范围保留两类明细", () => {
    const aggregated = buildNonScenarioRows(rows);
    expect(filterNonScenarioByOrderType(aggregated, "all")).toHaveLength(3);
  });

  it("按天合计会把同日两类记录相加", () => {
    const daily: NonScenarioDailyRow[] = [
      { order_type: "ckxs", stat_date: "2026-11-01", upload_count: 5, success_count: 4, fail_count: 1, audit_count: 0 },
      { order_type: "qjgl", stat_date: "2026-11-01", upload_count: 2, success_count: 2, fail_count: 0, audit_count: 0 },
      { order_type: "ckxs", stat_date: "2026-11-02", upload_count: 3, success_count: 3, fail_count: 0, audit_count: 0 },
    ];

    const merged = mergeNonScenarioDailyTotals(daily);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ stat_date: "2026-11-01", upload_count: 7 });
    expect(merged[1]).toMatchObject({ stat_date: "2026-11-02", upload_count: 3 });
  });

  it("分类趋势按日期对齐两条序列", () => {
    const daily: NonScenarioDailyRow[] = [
      { order_type: "ckxs", stat_date: "2026-11-01", upload_count: 5, success_count: 4, fail_count: 1, audit_count: 0 },
      { order_type: "qjgl", stat_date: "2026-11-02", upload_count: 2, success_count: 2, fail_count: 0, audit_count: 0 },
    ];

    expect(buildNonScenarioTypeTrend(daily)).toEqual({
      labels: ["11-01", "11-02"],
      storage: [5, 0],
      abandon: [0, 2],
    });
  });
});
