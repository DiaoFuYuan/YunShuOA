import { describe, expect, it, vi } from "vitest";
import { getWifiMarkerIdentityKey } from "../wifi/WifiMarkers";
import type { MobileMapPoint } from "./MobileMapApi";
import { fetchLatestCheckinTimes, shouldShowCheckin } from "./MobileMapCheckin";

function point(id: number, longitude: number): MobileMapPoint {
  return {
    id,
    wifi_mac: `mac-${id}`,
    longitude,
    latitude: 30.95,
    taskId: 395,
    taskIds: [395],
    taskName: "RE1437301",
    taskServiceCenter: "东岳乡镇服务中心",
  } as MobileMapPoint;
}

describe("mobile map check-in marker labels", () => {
  it("loads progress once per task and marks only checked-in points", async () => {
    const first = point(1, 105.45);
    const second = point(2, 105.46);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      data: {
        1: { visitA: { visit_status: "不在家", visit_time: "2026-09-05 19:48:34" } },
        2: { visitB: { visit_status: "已上门", visit_time: "2026-09-05 19:50:00" } },
      },
    }), { status: 200 }));

    const latestTimes = await fetchLatestCheckinTimes([first, second], "token", fetcher as typeof fetch);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(latestTimes.get(getWifiMarkerIdentityKey(first))).toBe("2026-09-05 19:48:34");
    expect(latestTimes.has(getWifiMarkerIdentityKey(second))).toBe(false);
  });

  it("keeps the newest valid time when one point belongs to multiple tasks", async () => {
    const sharedPoint = { ...point(8, 105.48), taskIds: [395, 396] };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const newer = String(input).includes("/396/");
      return new Response(JSON.stringify({
        data: {
          8: {
            visit: {
              visit_status: "不在家",
              visit_time: newer ? "2026-09-05 20:05:09" : "2026-09-05 19:48:34",
            },
          },
        },
      }), { status: 200 });
    });

    const latestTimes = await fetchLatestCheckinTimes([sharedPoint], "token", fetcher as typeof fetch);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(latestTimes.get(getWifiMarkerIdentityKey(sharedPoint))).toBe("2026-09-05 20:05:09");
  });

  it.each(["已蓄水", "已弃降", "已完成", "现场办结", "已完结"])(
    "hides check-in information when the point status is %s",
    async taskStatus => {
      const finishedPoint = { ...point(9, 105.49), task_status: taskStatus };
      const fetcher = vi.fn();

      expect(shouldShowCheckin(finishedPoint)).toBe(false);
      const latestTimes = await fetchLatestCheckinTimes([finishedPoint], "token", fetcher as typeof fetch);

      expect(fetcher).not.toHaveBeenCalled();
      expect(latestTimes.size).toBe(0);
    },
  );

  it("hides check-in information after the point leaves all todo tasks", async () => {
    const processedPoint = { ...point(10, 105.5), todoTaskIds: [] };
    const fetcher = vi.fn();

    expect(shouldShowCheckin(processedPoint)).toBe(false);
    expect((await fetchLatestCheckinTimes([processedPoint], "token", fetcher as typeof fetch)).size).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
