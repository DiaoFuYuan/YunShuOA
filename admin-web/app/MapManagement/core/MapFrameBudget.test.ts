import { expect, it } from "vitest";
import { MapFrameBudget } from "./MapFrameBudget";
it("only degrades sustained slow rendering, not one stall or a background pause", () => {
  const fast = new MapFrameBudget();
  for (let i = 0; i < 30; i++) expect(fast.sample(16.7)).toBe(false);
  expect(fast.sample(250)).toBe(false);
  expect(fast.sample(2000)).toBe(false);
  const slow = new MapFrameBudget();
  for (let i = 0; i < 19; i++) expect(slow.sample(45)).toBe(false);
  expect(slow.sample(45)).toBe(true);
});
