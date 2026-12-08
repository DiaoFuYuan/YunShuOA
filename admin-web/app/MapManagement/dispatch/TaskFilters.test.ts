import { expect, it } from "vitest";
import { filterTaskAreasByMap } from "./TaskFilters";
import type { FilterConditions } from "./TaskSelection";

it("保留本地图任务区域，包括点位条件为空的任务，仅排除其他地图", () => {
  const condition = (districts: string[]): FilterConditions => ({ operators: [], qualities: [], districts });
  const tasks = [
    { id: 1, filterConditions: condition(["map-anju"]) },
    { id: 2, filterConditions: condition(["map-pengxi"]) },
    { id: 3 },
  ];
  expect(filterTaskAreasByMap(tasks, "map-anju").map(task => task.id)).toEqual([1, 3]);
});
