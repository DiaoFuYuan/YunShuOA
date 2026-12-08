import { describe, expect, it } from "vitest";
import { buildPaginationItems } from ".";

describe("data admin pagination items", () => {
  it("shows every page when the total page count is small", () => {
    expect(buildPaginationItems(5, 1)).toEqual([1, 2, 3, 4, 5]);
  });

  it("shows the first five pages and an ending ellipsis near the beginning", () => {
    expect(buildPaginationItems(12, 2)).toEqual([1, 2, 3, 4, 5, "end-ellipsis", 12]);
  });

  it("shows pages around the current page with ellipses on both sides", () => {
    expect(buildPaginationItems(12, 7)).toEqual([1, "start-ellipsis", 6, 7, 8, "end-ellipsis", 12]);
  });

  it("shows the final five pages and a starting ellipsis near the end", () => {
    expect(buildPaginationItems(12, 11)).toEqual([1, "start-ellipsis", 8, 9, 10, 11, 12]);
  });
});
