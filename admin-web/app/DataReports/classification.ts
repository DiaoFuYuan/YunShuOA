import {
  matchesMarketCompanyDepartment,
  type MarketCompanyFilter,
} from "../Api/shared/MarketCompanyFilter";

export type WifiDataScope = "scenario" | "nonScenario";

type WifiLinkedRecord = {
  wifiDataId: number | null;
};

type PageResult<T> = {
  records: T[];
  total: number;
};

// 全量分类需要逐页拉取。200 条/页时 sc_ckxs 场景化（约 5000 行）要 25 次串行请求，
// 每次都要走 AES 解密 + JSON 解析，首屏与操作后重载都明显偏慢；500 条/页可把
// 请求数降到约 1/3（后端 `PageUtil.paginate` 对 page_size 无上限）。
const CLASSIFICATION_FETCH_PAGE_SIZE = 500;

export function filterByWifiDataScope<T extends WifiLinkedRecord>(
  records: T[],
  scope: WifiDataScope,
): T[] {
  return records.filter((record) => (
    scope === "scenario" ? record.wifiDataId !== null : record.wifiDataId === null
  ));
}

export function filterByMarketCompany<T>(
  records: T[],
  selectedCompany: MarketCompanyFilter,
  getDepartment: (record: T) => string | null | undefined,
): T[] {
  return records.filter((record) => (
    matchesMarketCompanyDepartment(getDepartment(record), selectedCompany)
  ));
}

/**
 * The current backend list routes do not expose a documented IS NULL filter for
 * wifi_data_id. Fetch every row visible to the current login before classifying,
 * otherwise filtering a single server page would produce incorrect totals/pages.
 */
export async function fetchAllVisibleRecords<T>(
  fetchPage: (pageNum: number, pageSize: number) => Promise<PageResult<T>>,
): Promise<T[]> {
  const records: T[] = [];
  let pageNum = 1;
  let total = 0;

  do {
    const result = await fetchPage(pageNum, CLASSIFICATION_FETCH_PAGE_SIZE);
    records.push(...result.records);
    total = result.total;
    if (result.records.length === 0 && records.length < total) {
      throw new Error("数据分类加载未完成，请稍后重试");
    }
    pageNum += 1;
  } while (records.length < total);

  return records;
}
