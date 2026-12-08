import { batchUpdateWifiTaskStatus } from "../Api/WifiDataApi";
import type { WifiDataScope } from "./classification";

const DEFAULT_WIFI_TASK_STATUS = "待处理";

/** 删除场景化报表记录后，将其关联点位恢复为数据库默认状态。 */
export async function resetDeletedScenarioWifiPoints(
  scope: WifiDataScope,
  wifiDataIds: Array<number | null>,
): Promise<number> {
  if (scope !== "scenario") return 0;

  const validIds = Array.from(new Set(wifiDataIds.filter(
    (id): id is number => id !== null && Number.isInteger(id) && id > 0,
  )));
  if (validIds.length === 0) return 0;

  return batchUpdateWifiTaskStatus(validIds, DEFAULT_WIFI_TASK_STATUS);
}
