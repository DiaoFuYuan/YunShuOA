/// <reference types="vite/client" />

// vite-env.d.ts — Vite 环境变量类型声明

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_CENTER_SLUG?: string;
  readonly VITE_AMAP_KEY?: string;
  readonly VITE_AMAP_API_URL?: string;
  readonly VITE_AMAP_API_FALLBACK_URL?: string;
  readonly VITE_AMAP_SECURITY_JSCODE?: string;
  readonly VITE_AMAP_SERVICE_HOST?: string;
  [key: string]: string | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
