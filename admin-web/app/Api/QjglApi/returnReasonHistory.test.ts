import { describe, expect, it } from "vitest";
import {
  isAutoAuditHistoryItem,
  parseReturnReasonHistory,
  type QjglReturnReasonHistoryItem,
} from ".";

function item(
  overrides: Partial<QjglReturnReasonHistoryItem> = {},
): QjglReturnReasonHistoryItem {
  return {
    time: "2026-12-03 10:14:46",
    reason: "客户姓名与工单不一致",
    reviewer: "张三",
    status: "已拒绝",
    source: "admin",
    ...overrides,
  };
}

describe("isAutoAuditHistoryItem", () => {
  it("识别 source=system 的自动审核记录", () => {
    expect(isAutoAuditHistoryItem(item({ source: "system" }))).toBe(true);
  });

  it("识别审核人为「系统审核」的记录", () => {
    expect(isAutoAuditHistoryItem(item({ reviewer: "系统审核" }))).toBe(true);
  });

  it("识别状态为「转人工核对」的记录", () => {
    expect(isAutoAuditHistoryItem(item({ status: "转人工核对", source: "history" }))).toBe(
      true,
    );
  });

  it("识别原因以「【自动审核】」开头的回填记录（无 source）", () => {
    expect(
      isAutoAuditHistoryItem(
        item({
          reason: "【自动审核】该工单现场材料仅包含视频，视频不参与自动审核，已转人工核对。",
          reviewer: "-",
          status: "",
          source: "",
        }),
      ),
    ).toBe(true);
  });

  it("管理员驳回记录不视为自动审核", () => {
    expect(isAutoAuditHistoryItem(item())).toBe(false);
  });
});

describe("parseReturnReasonHistory", () => {
  it("剔除自动审核条目，只保留人工驳回", () => {
    const raw = JSON.stringify([
      {
        time: "2026-12-02 17:05:11",
        reason: "【自动审核】已转人工核对。",
        reviewer: "系统审核",
        status: "转人工核对",
        source: "history",
      },
      {
        time: "2026-12-03 09:00:00",
        reason: "现场照片缺失",
        reviewer: "张三",
        status: "已拒绝",
        source: "admin",
      },
      {
        time: "2026-12-03 10:14:46",
        reason: "客户姓名不一致",
        reviewer: "系统审核",
        status: "已拒绝",
        source: "system",
      },
    ]);

    const parsed = parseReturnReasonHistory(raw);

    expect(parsed).toHaveLength(1);
    expect(parsed[0].reason).toBe("现场照片缺失");
    expect(parsed[0].source).toBe("admin");
  });

  it("全部是自动审核时返回空数组", () => {
    const raw = JSON.stringify([
      {
        time: "2026-12-03 10:14:46",
        reason: "【自动审核】视频不参与自动审核。",
        reviewer: "系统审核",
        status: "转人工核对",
        source: "system",
      },
    ]);

    expect(parseReturnReasonHistory(raw)).toEqual([]);
  });

  it("兼容数组入参与脏数据", () => {
    expect(parseReturnReasonHistory(null)).toEqual([]);
    expect(parseReturnReasonHistory("not json")).toEqual([]);
    expect(parseReturnReasonHistory([item()])).toHaveLength(1);
  });
});
