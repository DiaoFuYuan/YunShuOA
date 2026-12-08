import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { HttpsProxyAgent } from "https-proxy-agent";

declare const process: { env: Record<string, string | undefined> };

type ProxySelectionInput = {
  proxyTarget: string;
  proxyAgentUrl: string;
  noProxy: string;
  forceSystemProxy: boolean;
};

function matchesNoProxy(hostname: string, noProxy: string): boolean {
  const rules = noProxy
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  return rules.some((rule) => {
    if (rule === "*") {
      return true;
    }
    if (rule.startsWith(".")) {
      return hostname.endsWith(rule.slice(1));
    }
    return hostname === rule || hostname.endsWith(`.${rule}`);
  });
}

export function shouldUseSystemProxy({
  proxyTarget,
  proxyAgentUrl,
  noProxy,
  forceSystemProxy,
}: ProxySelectionInput): boolean {
  if (!proxyAgentUrl || !forceSystemProxy) {
    return false;
  }

  try {
    const { hostname, protocol } = new URL(proxyTarget);
    if (protocol !== "https:" && protocol !== "http:") {
      return false;
    }
    return !matchesNoProxy(hostname.toLowerCase(), noProxy);
  } catch {
    return false;
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const centerSlug = env.VITE_CENTER_SLUG || "sc-center";
  const remoteApi = env.VITE_REMOTE_API || "";

  // 本地开发时如果设置了 VITE_REMOTE_API，代理到远程服务器后端
  const proxyTarget = remoteApi || "http://127.0.0.1:9099";
  const proxyAgentUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || "";
  const noProxy = process.env.NO_PROXY || "";
  const forceSystemProxy = env.VITE_USE_SYSTEM_PROXY === "true";
  const proxyAgentOptions = {
    keepAlive: true,
    keepAliveMsecs: 1_000,
    maxSockets: 32,
  };
  // WHY: 这次 500 的根因是本机残留的系统代理端口失效，Vite 开发代理被迫走坏代理后直接报错。
  // 这里改为开发环境默认直连远端接口，仅在显式声明 VITE_USE_SYSTEM_PROXY=true 时才接入系统代理，
  // 避免浏览器里把真实后端错误和本机代理故障混在一起，排查成本会非常高。
  const remoteProxyAgent =
    shouldUseSystemProxy({
      proxyTarget,
      proxyAgentUrl,
      noProxy,
      forceSystemProxy,
    })
      ? new HttpsProxyAgent(proxyAgentUrl, proxyAgentOptions)
      : undefined;
  const exampleProxyAgent =
    shouldUseSystemProxy({
      proxyTarget: "https://www.example.com",
      proxyAgentUrl,
      noProxy,
      forceSystemProxy,
    })
      ? new HttpsProxyAgent(proxyAgentUrl, proxyAgentOptions)
      : undefined;

  return {
    // 生产构建基路径：/dash/sc-center/，本地开发保持 /
    base: mode === "production" ? `/dash/${centerSlug}/` : "/",
    publicDir: "static",
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          main: "index.html",
          mobileMap: "mobile-map.html",
        },
      },
    },
    server: {
      port: 5173,
      // WHY: Chrome can retain a broken 304 entry for Vite's module graph and
      // then report ERR_CACHE_READ_FAILURE for every imported source file.
      // Development modules must always be read from the dev server instead
      // of being recovered from the browser cache.
      headers: {
        "Cache-Control": "no-store",
      },
      proxy: {
        "/dev-api": {
          target: proxyTarget,
          changeOrigin: true,
          agent: remoteProxyAgent,
          rewrite: (path) => path.replace(/^\/dev-api/, ""),
        },
        // 文件/静态资源代理 — /api/ 前缀走 Nginx → Functions_web (36474)
        // 用于 <video>/<img>/<iframe> 标签的文件预览（不走 /dev-api → /dash-api 路线）
        "/api": {
          target: "https://www.example.com",
          changeOrigin: true,
          agent: exampleProxyAgent,
        },
      },
    },
    preview: {
      allowedHosts: true,
    },
  };
});
