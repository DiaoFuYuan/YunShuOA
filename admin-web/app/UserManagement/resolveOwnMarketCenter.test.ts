import { describe, expect, it } from "vitest";
import type { MarketDepartment } from "../Api/UserApi";
import { resolveOwnMarketCenter } from "./index";

const departments: MarketDepartment[] = [
  { id: 10, name: "市场部", path: "遂宁分公司 / 船山分公司 / 市场部" },
  { id: 11, name: "富源服务中心", path: "遂宁分公司 / 船山分公司 / 市场部 / 富源服务中心" },
  { id: 12, name: "九莲街道服务中心", path: "遂宁分公司 / 船山分公司 / 市场部 / 九莲街道服务中心" },
  { id: 20, name: "市场部", path: "遂宁分公司 / 射洪分公司 / 市场部" },
  { id: 21, name: "富源服务中心", path: "遂宁分公司 / 射洪分公司 / 市场部 / 富源服务中心" },
];

describe("resolveOwnMarketCenter 专业管理员本人服务中心解析", () => {
  it("全路径（空格斜杠）命中本级 + 服务中心", () => {
    expect(
      resolveOwnMarketCenter("遂宁分公司 / 船山分公司 / 市场部 / 九莲街道服务中心", departments),
    ).toEqual({
      level3Path: "遂宁分公司 / 船山分公司 / 市场部",
      level4Path: "遂宁分公司 / 船山分公司 / 市场部 / 九莲街道服务中心",
    });
  });

  it("无空格斜杠分隔也能解析", () => {
    expect(
      resolveOwnMarketCenter("遂宁分公司/船山分公司/市场部/富源服务中心", departments),
    ).toEqual({
      level3Path: "遂宁分公司 / 船山分公司 / 市场部",
      level4Path: "遂宁分公司 / 船山分公司 / 市场部 / 富源服务中心",
    });
  });

  it("跨区县同名服务中心限定在本人区县（射洪富源不误判为船山富源）", () => {
    expect(
      resolveOwnMarketCenter("遂宁分公司 / 射洪分公司 / 市场部 / 富源服务中心", departments),
    ).toEqual({
      level3Path: "遂宁分公司 / 射洪分公司 / 市场部",
      level4Path: "遂宁分公司 / 射洪分公司 / 市场部 / 富源服务中心",
    });
  });

  it("部门路径不含市场部时返回 null（走区县锁定兜底）", () => {
    expect(resolveOwnMarketCenter("遂宁分公司 / 船山分公司 / 集客部 / 商客服务中心", departments)).toBeNull();
  });

  it("市场部路径下无服务中心或路径与部门树不一致时返回 null", () => {
    expect(resolveOwnMarketCenter("遂宁分公司 / 船山分公司 / 市场部", departments)).toBeNull();
    expect(resolveOwnMarketCenter("遂宁分公司 / 船山分公司 / 市场部 / 不存在服务中心", departments)).toBeNull();
  });

  it("空值与 null 返回 null", () => {
    expect(resolveOwnMarketCenter("", departments)).toBeNull();
    expect(resolveOwnMarketCenter(null, departments)).toBeNull();
    expect(resolveOwnMarketCenter(undefined, departments)).toBeNull();
  });
});
