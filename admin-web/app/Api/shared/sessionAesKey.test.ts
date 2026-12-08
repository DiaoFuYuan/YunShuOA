import { describe, it, expect, beforeEach } from "vitest";
import {
  setSessionAesKey,
  clearSessionAesKey,
  hasSessionAesKey,
  getSessionAesKey,
} from "./sessionAesKey";

describe("sessionAesKey", () => {
  beforeEach(() => {
    clearSessionAesKey();
  });

  it("初始状态无密钥", () => {
    expect(hasSessionAesKey()).toBe(false);
    expect(getSessionAesKey()).toBeNull();
  });

  it("set 后 has/get 返回同值", () => {
    const hex = "ab".repeat(32);
    setSessionAesKey(hex);
    expect(hasSessionAesKey()).toBe(true);
    expect(getSessionAesKey()).toBe(hex);
  });

  it("clear 后密钥归零", () => {
    setSessionAesKey("ab".repeat(32));
    clearSessionAesKey();
    expect(hasSessionAesKey()).toBe(false);
    expect(getSessionAesKey()).toBeNull();
  });

  it("重复 set 覆盖旧密钥", () => {
    setSessionAesKey("ab".repeat(32));
    setSessionAesKey("cd".repeat(32));
    expect(getSessionAesKey()).toBe("cd".repeat(32));
  });
});
