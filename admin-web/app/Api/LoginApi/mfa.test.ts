import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyRecoveryMfa, verifyTotpMfa } from ".";

describe("MFA API", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => null),
      removeItem: vi.fn(),
      setItem: vi.fn(),
    });
    vi.stubGlobal("window", {
      location: { hostname: "localhost" },
    });
    vi.stubGlobal("document", { cookie: "XSRF-TOKEN=csrf-mfa-token" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("verifies a TOTP transaction with Cookie credentials enabled", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ code: 200, msg: "认证成功", token: "token-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyTotpMfa("transaction-1", "123456")).resolves.toBe("token-1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/dev-api/api/sys/mfa/totp/verify",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({
          mfa_transaction_id: "transaction-1",
          code: "123456",
        }),
      }),
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-mfa-token");
  });

  it("submits recovery codes through the dedicated endpoint", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ code: 200, msg: "认证成功" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyRecoveryMfa("transaction-2", "recovery-code")).resolves.toBe("");
    expect(fetchMock).toHaveBeenCalledWith(
      "/dev-api/api/sys/mfa/recovery/verify",
      expect.objectContaining({
        credentials: "include",
        body: JSON.stringify({
          mfa_transaction_id: "transaction-2",
          recovery_code: "recovery-code",
        }),
      }),
    );
  });
});
