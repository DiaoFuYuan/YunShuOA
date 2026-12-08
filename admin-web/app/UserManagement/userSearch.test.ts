import { describe, expect, it } from "vitest";
import { matchesManagedUserSearch } from "./userSearch";

const user = {
  account: "13800000001",
  realName: "张三",
  nickname: "小张",
  phone: "13800000001",
  email: "zhangsan@example.com",
  department: "船山服务中心",
};

describe("matchesManagedUserSearch", () => {
  it("retains single-keyword cross-field matching", () => {
    expect(matchesManagedUserSearch(user, "张三")).toBe(true);
    expect(matchesManagedUserSearch(user, "船山")).toBe(true);
    expect(matchesManagedUserSearch(user, "not-found")).toBe(false);
  });

  it.each([",", "，", ":", "："])("matches any number separated by %s", (separator) => {
    expect(matchesManagedUserSearch(user, `13900000000${separator}13800000001`)).toBe(true);
    expect(matchesManagedUserSearch(user, `13900000000${separator}13700000002`)).toBe(false);
  });

  it("ignores empty terms and surrounding whitespace", () => {
    expect(matchesManagedUserSearch(user, " , ： 13800000001 : ")).toBe(true);
    expect(matchesManagedUserSearch(user, " , ： : ")).toBe(true);
  });
});