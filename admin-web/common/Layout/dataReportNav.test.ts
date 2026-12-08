import { describe, expect, it } from "vitest";
import {
  COLLECTION_TABS,
  DATA_REPORT_GROUPS,
  filterCollectionTabs,
  filterDataReportGroups,
  getVisibleCollectionTabKeys,
  getVisibleDataReportTabKeys,
  isThirdLevelTabVisible,
} from "./dataReportNav";

/**
 * 这组用例守住「权限页开关控制侧边栏显示」的行为：
 * 后端 my-access 的 forms 只列出已启用的表单，前端据此过滤三级选项卡。
 */
describe("third-level tab visibility", () => {
  it("shows every tab when permissions are not loaded yet", () => {
    expect(filterDataReportGroups(null)).toHaveLength(DATA_REPORT_GROUPS.length);
    expect(filterCollectionTabs(undefined)).toHaveLength(COLLECTION_TABS.length);
  });

  it("hides a tab whose form has no enabled action", () => {
    const permissions = {
      sc_ckxs_form: ["query", "create", "edit", "delete"],
      sc_qjgl_form: ["query"],
      // sc_xcbj_form 未出现：视为开关已关闭
      sc_non_scenario_ckxs_form: ["query"],
      sc_non_scenario_qjgl_form: ["query"],
    };
    const groups = filterDataReportGroups(permissions);
    const scenario = groups.find((group) => group.key === "scenario");

    expect(scenario?.children.map((child) => child.key)).toEqual([
      "scenarioCkxs",
      "scenarioAbandon",
    ]);
    expect(isThirdLevelTabVisible("sc_xcbj_form", permissions)).toBe(false);
    expect(getVisibleDataReportTabKeys(permissions)).toEqual([
      "scenarioCkxs",
      "scenarioAbandon",
      "nonScenarioCkxs",
      "nonScenarioAbandon",
    ]);
  });

  it("hides an empty group instead of rendering a blank header", () => {
    const permissions = {
      sc_ckxs_form: ["query"],
      sc_non_scenario_ckxs_form: ["query"],
    };
    const groups = filterDataReportGroups(permissions);

    expect(groups.map((group) => group.key)).toEqual(["scenario", "nonScenario"]);
    expect(groups[0].children.map((child) => child.key)).toEqual(["scenarioCkxs"]);
    expect(groups[1].children.map((child) => child.key)).toEqual(["nonScenarioCkxs"]);
  });

  it("hides the non-scenario group entirely when both tabs are off", () => {
    const permissions = { sc_ckxs_form: ["query"] };
    const groups = filterDataReportGroups(permissions);

    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("scenario");
  });

  it("filters collection tabs independently", () => {
    const permissions = {
      sc_ljsj_form: ["query"],
      sc_qzsj_propaganda_form: ["query"],
    };

    expect(getVisibleCollectionTabKeys(permissions)).toEqual(["ljsj", "propaganda"]);
    expect(getVisibleCollectionTabKeys({})).toEqual([]);
  });
});
