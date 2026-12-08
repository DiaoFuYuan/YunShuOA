import { useCallback, useEffect, useState } from "react";
import { AppShell } from "./AppShell";
import { LoginPage } from "./Login";
import {
  onAuthExpired,
  startInactivityTimer,
  validateCurrentSession,
} from "./Api/LoginApi";
import { clearManagedMarketUsersCache } from "./Api/UserApi";
import { asset } from "../utils/assetPath";
import { getMobileMapRequest } from "./MobileMapMode";
import { MobileMapPage } from "./MapManagement/mobilemap/MobileMapPage";

type AuthState = "loading" | "authenticated" | "unauthenticated";

const BASE = asset("").replace(/\/$/, "") || "/";

/** 从当前 URL 中提取路由路径（去掉 BASE 前缀，保留前导 /） */
function getRoute(): string {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (BASE !== "/" && path.startsWith(BASE.replace(/\/+$/, ""))) {
    const sub = path.slice(BASE.replace(/\/+$/, "").length);
    return sub || "/";
  }
  return path;
}

/** SPA 内部路由跳转（替换当前历史记录，保留 query/hash） */
function replaceRoute(route: string) {
  const base = BASE.replace(/\/+$/, "");
  const search = window.location.search;
  const hash = window.location.hash;
  window.history.replaceState(null, "", `${base}${route}${search}${hash}`);
}

export function App() {
  if (getMobileMapRequest().enabled) {
    return <MobileMapPage />;
  }

  return <AuthenticatedAdminApp />;
}

function AuthenticatedAdminApp() {
  // HttpOnly Cookie 无法由 JavaScript 读取，启动时必须向后端确认会话状态。
  const [authState, setAuthState] = useState<AuthState>("loading");
  const [optimisticUserName, setOptimisticUserName] = useState<string | null>(null);
  const [initialUserLoaded, setInitialUserLoaded] = useState(false);
  // 全局 401 回调 —— ApiBaseClient 收到 401 时触发重新登录
  const handleAuthExpired = useCallback(() => {
    clearManagedMarketUsersCache();
    setOptimisticUserName(null);
    setInitialUserLoaded(false);
    setAuthState("unauthenticated");
    replaceRoute("/login");
  }, []);

  useEffect(() => {
    onAuthExpired(handleAuthExpired);
  }, [handleAuthExpired]);

  // 启动时验证 token 有效性
  useEffect(() => {
    if (authState !== "loading") return;

    let cancelled = false;

    void (async () => {
      const session = await validateCurrentSession();
      if (cancelled) return;
      if (session) {
        const name = session.user.real_name || session.user.nick_name || session.user.user_name || null;
        setOptimisticUserName(name);
        setInitialUserLoaded(true);
        startInactivityTimer();
        setAuthState("authenticated");
      } else {
        clearManagedMarketUsersCache();
        setOptimisticUserName(null);
        setInitialUserLoaded(false);
        setAuthState("unauthenticated");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authState]);

  const handleLogin = useCallback((userHint?: string) => {
    // LoginPage 内部已调用 setToken(token)，这里只需启动计时器并切状态
    clearManagedMarketUsersCache();
    startInactivityTimer();
    setOptimisticUserName(userHint?.trim() || null);
    setInitialUserLoaded(false);
    setAuthState("authenticated");
  }, []);

  // ---- 路由分流 ----
  const route = getRoute();

  // 根路径 / → 重定向到 /login
  if (route === "/") {
    replaceRoute("/login");
    return <LoginPage onLogin={handleLogin} />;
  }

  // /login 路径：始终显示登录页
  if (route === "/login") {
    if (authState === "loading") {
      return (
        <div className="app-loading" role="status" aria-live="polite">
          <div className="app-loading__card">
            <div className="app-loading__spinner" aria-hidden="true" />
            <h1>正在验证登录状态</h1>
          </div>
        </div>
      );
    }
    // 已登录用户访问 /login：直接跳转主界面
    if (authState === "authenticated") {
      replaceRoute("/dfymap");
      return <AppShell initialUserName={optimisticUserName} initialUserLoaded={initialUserLoaded} />;
    }
    return <LoginPage onLogin={handleLogin} />;
  }

  // 其他路径：需要认证
  if (authState === "loading") {
    return (
      <div className="app-loading" role="status" aria-live="polite">
        <div className="app-loading__card">
          <div className="app-loading__spinner" aria-hidden="true" />
          <h1>正在验证登录状态</h1>
        </div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    replaceRoute("/login");
    return <LoginPage onLogin={handleLogin} />;
  }

  return <AppShell initialUserName={optimisticUserName} initialUserLoaded={initialUserLoaded} />;
}
