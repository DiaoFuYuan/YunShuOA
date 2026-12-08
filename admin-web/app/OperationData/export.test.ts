import { afterEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import type {
  ScDatasummaryYwRow,
  ScServiceDatasummaryYwRow,
  ScServiceVillageDatasummaryYwRow,
} from "../Api/Api";
import {
  fetchScDatasummaryYwPage,
  fetchScServiceDatasummaryYwPage,
  fetchScServiceVillageDatasummaryYwPage,
} from "../Api/Api";
import {
  exportDistrictSummaryFull,
  exportServiceCenterSummaryFull,
  exportVillageSummaryFull,
} from "./export";

vi.mock("xlsx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("xlsx")>()),
  writeFile: vi.fn(),
}));

vi.mock("../Api/Api", () => ({
  fetchScDatasummaryYwPage: vi.fn(),
  fetchScServiceDatasummaryYwPage: vi.fn(),
  fetchScServiceVillageDatasummaryYwPage: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
});

const METRICS = {
  dispatch_count: 10,
  dispatch_a_count: 8,
  dispatch_a_poor_count: 3,
  dispatch_b_count: 2,
  dispatch_b_poor_count: 1,
  checkin_count: 5,
  storage_count: 2,
  abandon_count: 0,
  onsite_done_count: 1,
  created_at: "2026-10-13T15:42:03+08:00",
  updated_at: "2026-10-13T15:42:03+08:00",
};

/** 按 page_num/page_size 切片的分页桩，同时记录每次请求用的 page_size。 */
function pagedStub<TRow>(all: TRow[]): (pageSizes: number[]) => ReturnType<typeof vi.fn> {
  return (pageSizes: number[]) =>
    vi.fn(async (query: { page_num: number; page_size: number }) => {
      pageSizes.push(query.page_size);
      const start = (query.page_num - 1) * query.page_size;
      return { rows: all.slice(start, start + query.page_size), total: all.length };
    });
}

function districtRow(id: number, district: string): ScDatasummaryYwRow {
  return { id, district, ...METRICS };
}

function serviceRow(id: number): ScServiceDatasummaryYwRow {
  return { id, district: "射洪县", service_center: `服务中心${id}`, ...METRICS };
}

function villageRow(id: number): ScServiceVillageDatasummaryYwRow {
  return {
    id,
    district: "射洪县",
    service_center: `服务中心${id}`,
    village_id: `SC_SN_ZRC_${id}_测试村`,
    ...METRICS,
  };
}

function readSheet(book: XLSX.WorkBook) {
  const sheet = book.Sheets[book.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
}

describe("运营数据汇总全量导出", () => {
  it("区县汇总导出全部行并包含区县、九项指标与更新时间列", async () => {
    const pageSizes: number[] = [];
    const rows = ["射洪县", "安居区", "大英县", "船山区", "蓬溪县", "全市"]
      .map((district, index) => districtRow(index + 1, district));
    vi.mocked(fetchScDatasummaryYwPage).mockImplementation(pagedStub(rows)(pageSizes));

    const exported = await exportDistrictSummaryFull();

    expect(exported).toBe(6);
    expect(pageSizes).toEqual([500]);
    const [book, filename] = vi.mocked(XLSX.writeFile).mock.calls[0];
    expect(filename).toMatch(/^区县运营数据汇总-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const data = readSheet(book as XLSX.WorkBook);
    expect(data[0]).toEqual([
      "区县", "派单量", "A类派单", "其中A类质差", "B类派单",
      "其中B类质差", "已打卡量", "蓄水量", "弃降量", "现场办结量", "数据更新时间",
    ]);
    expect(data).toHaveLength(7);
    expect(data[1]).toEqual(["射洪县", 10, 8, 3, 2, 1, 5, 2, 0, 1, "2026-10-13 15:42:03"]);
    expect(data[6][0]).toBe("全市");
  });

  it("自然村汇总顺序翻页拉全量，不遗漏也不重复", async () => {
    const pageSizes: number[] = [];
    const rows = Array.from({ length: 1200 }, (_, index) => villageRow(index + 1));
    const stub = pagedStub(rows)(pageSizes);
    vi.mocked(fetchScServiceVillageDatasummaryYwPage).mockImplementation(stub);

    const exported = await exportVillageSummaryFull();

    expect(exported).toBe(1200);
    // 1200 行 / 每页 500 → 3 次请求，且始终使用统一的导出页大小。
    expect(stub).toHaveBeenCalledTimes(3);
    expect(pageSizes).toEqual([500, 500, 500]);
    expect(stub.mock.calls.map((call) => call[0].page_num)).toEqual([1, 2, 3]);

    const [book] = vi.mocked(XLSX.writeFile).mock.calls[0];
    const data = readSheet(book as XLSX.WorkBook);
    expect(data[0].slice(0, 3)).toEqual(["区县", "服务中心", "自然村ID"]);
    expect(data).toHaveLength(1201);
    // 翻页拼接后顺序与源数据一致，首末行都能对上。
    expect(data[1][2]).toBe("SC_SN_ZRC_1_测试村");
    expect(data[1200][2]).toBe("SC_SN_ZRC_1200_测试村");
  });

  it("服务中心导出全表，不传任何筛选参数", async () => {
    const pageSizes: number[] = [];
    const stub = pagedStub([serviceRow(1), serviceRow(2)])(pageSizes);
    vi.mocked(fetchScServiceDatasummaryYwPage).mockImplementation(stub);

    const exported = await exportServiceCenterSummaryFull();

    expect(exported).toBe(2);
    expect(pageSizes).toEqual([500]);
    // 导出固定为全表：请求里只能有分页参数，不能带 district / keyword。
    expect(stub.mock.calls[0][0]).toEqual({ page_num: 1, page_size: 500 });
  });

  it("自然村导出同样从第 1 页拉全表", async () => {
    const pageSizes: number[] = [];
    const rows = Array.from({ length: 700 }, (_, index) => villageRow(index + 1));
    const stub = pagedStub(rows)(pageSizes);
    vi.mocked(fetchScServiceVillageDatasummaryYwPage).mockImplementation(stub);

    const exported = await exportVillageSummaryFull();

    expect(exported).toBe(700);
    // 700 行 / 每页 500 → 2 次请求，均不带筛选参数。
    expect(stub.mock.calls.map((call) => call[0])).toEqual([
      { page_num: 1, page_size: 500 },
      { page_num: 2, page_size: 500 },
    ]);
  });

  it("没有数据时不生成空文件", async () => {
    vi.mocked(fetchScDatasummaryYwPage).mockImplementation(
      pagedStub<ScDatasummaryYwRow>([])([]),
    );

    await expect(exportDistrictSummaryFull()).rejects.toThrow("暂无可导出的数据");
    expect(XLSX.writeFile).not.toHaveBeenCalled();
  });

  it("文本以公式符号开头时前置单引号，避免表格公式注入", async () => {
    const rows: ScServiceVillageDatasummaryYwRow[] = [
      { ...villageRow(1), village_id: "=cmd|'/C calc'!A1" },
    ];
    vi.mocked(fetchScServiceVillageDatasummaryYwPage).mockImplementation(
      pagedStub(rows)([]),
    );

    await exportVillageSummaryFull();

    const [book] = vi.mocked(XLSX.writeFile).mock.calls[0];
    const data = readSheet(book as XLSX.WorkBook);
    expect(data[1][2]).toBe("'=cmd|'/C calc'!A1");
  });
});
