import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createManagedUser, updateManagedUser, type ManagedUserPayload } from "./index";
import { getPublicKey, rsaEncrypt } from "../LoginApi";
import { postJsonMessage, putJsonMessage } from "../shared/ApiBaseClient";

vi.mock("../LoginApi", () => ({
  getPublicKey: vi.fn(async () => ({ publicKey: "test-public-key" })),
  rsaEncrypt: vi.fn(async () => "encrypted-password"),
}));
vi.mock("../shared/ApiBaseClient", async (importOriginal) => ({
  ...await importOriginal<typeof import("../shared/ApiBaseClient")>(),
  postJsonMessage: vi.fn(async () => "成功"),
  putJsonMessage: vi.fn(async () => "成功"),
}));

const payload: ManagedUserPayload = {
  account: "test-user", deptId: 1, email: "", gender: "男", nickname: "测试",
  phone: "13900000001", postType: "普通", realName: "测试", status: "0", workType: "0",
  workOrderNo: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", { sessionStorage: { removeItem: vi.fn() } });
});
afterEach(() => vi.unstubAllGlobals());

describe("新增用户密码提交", () => {
  it("手填密码时加密后提交", async () => {
    await createManagedUser({ ...payload, password: "Custom123!" });
    expect(getPublicKey).toHaveBeenCalledOnce();
    expect(rsaEncrypt).toHaveBeenCalledWith("Custom123!", "test-public-key");
    expect(postJsonMessage).toHaveBeenCalledWith(
      "/api/sys/system/user", expect.objectContaining({ password: "encrypted-password" }), "新增用户失败",
    );
  });

  it.each([undefined, "", "   "])("密码 %j 时不传 password，由后端套用默认初始密码", async (password) => {
    await createManagedUser({ ...payload, password });
    // 前端不再硬编码默认密码（曾为 123456），避免与后端 sys.user.initPassword 不一致
    expect(getPublicKey).not.toHaveBeenCalled();
    expect(rsaEncrypt).not.toHaveBeenCalled();
    expect(vi.mocked(postJsonMessage).mock.calls[0][1]).not.toHaveProperty("password");
  });

  it("编辑已有用户不会重置密码", async () => {
    await updateManagedUser(1, payload);
    expect(rsaEncrypt).not.toHaveBeenCalled();
    expect(vi.mocked(putJsonMessage).mock.calls[0][1]).not.toHaveProperty("password");
  });
});
