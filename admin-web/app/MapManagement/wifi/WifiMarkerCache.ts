import {
  getMaxWifiMarkerId,
  mergeWifiMarkerRows,
  normalizeWifiMarkerRows,
  type WifiMarkerInput,
  type WifiMarkerRow,
} from "./WifiMarkers";

const DB_NAME = "map-management-wifi-marker-cache";
const DB_VERSION = 1;
const STORE_NAME = "datasets";
const CACHE_KEY = "default";
// v5 起缓存只保存完整数据库数据。升级版本会自动淘汰旧的 bbox 局部缓存，
// 防止第二次进入地图时误把局部数据当成全量数据。
const CACHE_SCHEMA_VERSION = 5;

export type WifiMarkerCacheRecord = {
  id: string;
  schemaVersion?: number;
  rows: WifiMarkerRow[];
  count: number;
  savedAt: number;
  maxDatabaseId: number | null;
  databaseTotal: number | null;
  maxUpdatedAt: string | null;
};

export type WifiMarkerCacheMetadata = {
  databaseTotal?: number | null;
  maxDatabaseId?: number | null;
  maxUpdatedAt?: string | null;
};

export type WifiMarkerSyncMetadata = {
  total: number;
  maxId: number;
  maxUpdatedAt: string | null;
};

export function buildWifiMarkerCacheMetadata(
  metadata: WifiMarkerSyncMetadata | null,
  fallbackTotal: number,
): WifiMarkerCacheMetadata {
  if (!metadata) return { databaseTotal: fallbackTotal };
  return {
    databaseTotal: metadata.total,
    maxDatabaseId: metadata.maxId,
    maxUpdatedAt: metadata.maxUpdatedAt,
  };
}

export async function loadWifiMarkerCache(cacheKey = CACHE_KEY): Promise<WifiMarkerRow[] | null> {
  const record = await loadWifiMarkerCacheRecord(cacheKey);
  return record?.rows.length ? record.rows : null;
}

export async function loadWifiMarkerCacheRecord(cacheKey = CACHE_KEY): Promise<WifiMarkerCacheRecord | null> {
  if (!canUseIndexedDb()) return null;

  try {
    const db = await openCacheDb();
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const record = await requestToPromise<WifiMarkerCacheRecord | undefined>(
        tx.objectStore(STORE_NAME).get(cacheKey)
      );
      return normalizeCacheRecord(record, cacheKey);
    } finally {
      db.close();
    }
  } catch (error) {
    console.warn("读取 WiFi 点位本地缓存失败", error);
    return null;
  }
}

export async function saveWifiMarkerCache(
  rows: WifiMarkerRow[],
  cacheKey = CACHE_KEY,
  metadata?: WifiMarkerCacheMetadata,
): Promise<void> {
  if (!canUseIndexedDb()) return;

  // 缓存边界再次按经纬度压缩，避免任何调用方把重复的采样记录写回本地。
  const uniqueRows = mergeWifiMarkerRows([], rows);

  try {
    const db = await openCacheDb();
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      if (uniqueRows.length === 0) {
        tx.objectStore(STORE_NAME).delete(cacheKey);
        await transactionDone(tx);
        return;
      }
      tx.objectStore(STORE_NAME).put({
        id: cacheKey,
        schemaVersion: CACHE_SCHEMA_VERSION,
        rows: uniqueRows,
        count: uniqueRows.length,
        savedAt: Date.now(),
        maxDatabaseId: metadata?.maxDatabaseId ?? getMaxWifiMarkerId(uniqueRows),
        databaseTotal: metadata?.databaseTotal ?? null,
        maxUpdatedAt: metadata?.maxUpdatedAt ?? null,
      } satisfies WifiMarkerCacheRecord);
      await transactionDone(tx);
    } finally {
      db.close();
    }
  } catch (error) {
    console.warn("写入 WiFi 点位本地缓存失败", error);
  }
}

export async function mergeWifiMarkerCache(incomingRows: WifiMarkerRow[], cacheKey = CACHE_KEY): Promise<WifiMarkerRow[] | null> {
  if (incomingRows.length === 0) return loadWifiMarkerCache(cacheKey);
  const existingRecord = await loadWifiMarkerCacheRecord(cacheKey);
  const mergedRows = mergeWifiMarkerRows(existingRecord?.rows ?? [], incomingRows);
  await saveWifiMarkerCache(mergedRows, cacheKey);
  return mergedRows;
}

function normalizeCacheRecord(record: WifiMarkerCacheRecord | undefined, cacheKey = CACHE_KEY): WifiMarkerCacheRecord | null {
  if (!record?.rows?.length) return null;
  if (record.schemaVersion !== CACHE_SCHEMA_VERSION) return null;
  const rows = normalizeWifiMarkerRows(record.rows as unknown as WifiMarkerInput[]);
  if (rows.length === 0) return null;

  return {
    id: record.id ?? cacheKey,
    schemaVersion: CACHE_SCHEMA_VERSION,
    rows,
    count: rows.length,
    savedAt: record.savedAt ?? 0,
    maxDatabaseId: record.maxDatabaseId ?? getMaxWifiMarkerId(rows),
    databaseTotal: typeof record.databaseTotal === "number" ? record.databaseTotal : null,
    maxUpdatedAt: typeof record.maxUpdatedAt === "string" ? record.maxUpdatedAt : null,
  };
}

export function isWifiMarkerCacheCurrent(
  record: WifiMarkerCacheRecord | null,
  metadata: { total: number; maxId: number; maxUpdatedAt: string | null },
): boolean {
  return record !== null &&
    record.databaseTotal === metadata.total &&
    record.maxDatabaseId === metadata.maxId &&
    record.maxUpdatedAt === metadata.maxUpdatedAt;
}

function canUseIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("WiFi 点位缓存数据库升级被阻塞"));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
