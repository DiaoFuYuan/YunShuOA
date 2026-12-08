import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login, logout, triggerAuthExpired, verifyClickCaptcha } from ".";
import { clearSessionAesKey, getSessionAesKey, setSessionAesKey } from "../shared/sessionAesKey";

describe("login API contract", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => null),
      removeItem: vi.fn(),
      setItem: vi.fn(),
    });
    vi.stubGlobal("window", { location: { hostname: "localhost" } });
    vi.stubGlobal("document", { cookie: "XSRF-TOKEN=csrf-login-token" });
    vi.stubGlobal("crypto", {
      subtle: {
        importKey: vi.fn(async () => ({})),
        encrypt: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer),
      },
      getRandomValues: vi.fn((bytes: Uint8Array) => bytes.fill(7)),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("submits RSA ciphertext, kid, an empty legacy password, and captcha ticket as FormData", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 200,
            public_key: "-----BEGIN PUBLIC KEY-----\nAQID\n-----END PUBLIC KEY-----",
            kid: "rsa-key-1",
            alg: "RSA-OAEP-256",
            expires_at: "2099-01-01T00:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 200, token: "legacy-token" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      login({ username: "admin", password: "secret", captchaTicket: "ticket-1" }),
    ).resolves.toEqual({ status: "authenticated", token: "legacy-token" });

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("/dev-api/api/sys/login");
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>)["X-Dash-Center"]).toBe("sc-center");
    expect((init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-login-token");
    const form = init.body as FormData;
    expect(form.get("username")).toBe("admin");
    expect(form.get("password")).toBe("");
    expect(form.get("password_cipher")).toBe("AQID");
    expect(form.get("kid")).toBe("rsa-key-1");
    expect(form.get("captcha_ticket")).toBe("ticket-1");
  });

  it("rejects login before any request when the captcha ticket is missing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      login({ username: "admin", password: "secret", captchaTicket: " " }),
    ).rejects.toThrow("请先完成人机验证");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("copies the CSRF cookie into click captcha verification requests", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ code: 200, captcha_ticket: "ticket-2" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      verifyClickCaptcha("challenge-1", [{ x: 0.25, y: 0.5, order: 1 }]),
    ).resolves.toBe("ticket-2");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/dev-api/api/sys/captcha/verify");
    expect((init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-login-token");
  });
});

describe("session aes key lifecycle", () => {
  beforeEach(() => {
    clearSessionAesKey();
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => null),
      removeItem: vi.fn(),
      setItem: vi.fn(),
    });
    vi.stubGlobal("window", {
      location: { hostname: "localhost" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", { cookie: "XSRF-TOKEN=csrf-login-token" });
    vi.stubGlobal("crypto", {
      subtle: {
        importKey: vi.fn(async () => ({})),
        encrypt: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer),
      },
      getRandomValues: vi.fn((bytes: Uint8Array) => bytes.fill(7)),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSessionAesKey();
  });

  it("stores enc_key from login response in memory only", async () => {
    const encKey = "ab".repeat(32);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 200,
            public_key: "-----BEGIN PUBLIC KEY-----\nAQID\n-----END PUBLIC KEY-----",
            kid: "rsa-key-1",
            alg: "RSA-OAEP-256",
            expires_at: "2099-01-01T00:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 200, data: { enc_key: encKey } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await login({ username: "admin", password: "secret", captchaTicket: "ticket-1" });
    expect(getSessionAesKey()).toBe(encKey);
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("clears session key on logout", async () => {
    setSessionAesKey("ab".repeat(32));
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ code: 200 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ));

    await logout();
    expect(getSessionAesKey()).toBeNull();
  });

  it("clears session key when auth expires", () => {
    setSessionAesKey("ab".repeat(32));
    triggerAuthExpired();
    expect(getSessionAesKey()).toBeNull();
  });
});
