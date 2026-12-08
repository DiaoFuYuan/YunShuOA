const { request } = require('../network/request');

const WIFI_POINT_QUERY_PAGE_SIZE = 100;

const WIFI_POINT_SOURCES = [
  { endpoint: '/sc_ckxs/', key: 'ckxs', label: '触客蓄水' },
  { endpoint: '/sc_qjgl/', key: 'qjgl', label: '弃降' },
  { endpoint: '/sc_xcbj/', key: 'xcbj', label: '现场办结' },
];

function normalizeWifiDataId(value) {
  return String(value ?? '').trim();
}

function getWifiDataId(record = {}) {
  const wifiData = record.sc_wifi_data || record.wifi_data || record.wifiData || {};
  return normalizeWifiDataId(record.wifi_data_id ?? record.wifiDataId ?? wifiData.id);
}

function getWorkOrderStatus(record = {}) {
  return String(
    record.work_order_status ?? record.workOrderStatus ?? record.status ?? record.audit_status ?? '',
  ).trim();
}

function isCompletedWorkOrder(record = {}) {
  return /已完成|已完结|完成|完结|闭环/.test(getWorkOrderStatus(record));
}

function extractListBody(response) {
  const responseData = response?.data || {};
  return responseData.data && typeof responseData.data === 'object'
    ? responseData.data
    : responseData;
}

function rowsFromResponse(response) {
  const body = extractListBody(response);
  if (Array.isArray(body.rows)) return body.rows;
  if (Array.isArray(body.items)) return body.items;
  if (Array.isArray(body.list)) return body.list;
  if (Array.isArray(body)) return body;
  return [];
}

function totalFromResponse(response, fallback) {
  const body = extractListBody(response);
  const total = Number(body.total ?? body.count);
  return Number.isFinite(total) ? total : fallback;
}

async function findWifiPointDuplicateInSource(wifiDataId, source, requestFn) {
  const targetId = normalizeWifiDataId(wifiDataId);

  async function inspectPage(pageNum, loadedCount, matchedRecord = null) {
    const response = await requestFn({
      url: source.endpoint,
      method: 'GET',
      data: {
        wifi_data_id: targetId,
        page_num: pageNum,
        page_size: WIFI_POINT_QUERY_PAGE_SIZE,
      },
    });
    if (response?.statusCode !== 200) {
      const message = response?.data?.detail || response?.data?.msg || '点位查重失败';
      throw new Error(message);
    }

    const rows = rowsFromResponse(response);
    const pageMatches = rows.filter((record) => getWifiDataId(record) === targetId);
    const completedRecord = pageMatches.find((record) => (
      source.key === 'xcbj' || isCompletedWorkOrder(record)
    ));
    if (completedRecord) {
      return {
        duplicate: true,
        source: source.label,
        sourceKey: source.key,
        record: completedRecord,
        status: getWorkOrderStatus(completedRecord),
        completed: true,
      };
    }
    const nextMatchedRecord = matchedRecord || pageMatches[0] || null;

    const nextLoadedCount = loadedCount + rows.length;
    const total = totalFromResponse(response, nextLoadedCount);
    if (rows.length > 0 && nextLoadedCount < total) {
      return inspectPage(pageNum + 1, nextLoadedCount, nextMatchedRecord);
    }
    if (nextMatchedRecord) {
      return {
        duplicate: true,
        source: source.label,
        sourceKey: source.key,
        record: nextMatchedRecord,
        status: getWorkOrderStatus(nextMatchedRecord),
        completed: false,
      };
    }
    return { duplicate: false, source: '', sourceKey: '', record: null, status: '', completed: false };
  }

  return inspectPage(1, 0);
}

async function checkWifiPointDuplicate(wifiDataId, options = {}) {
  const targetId = normalizeWifiDataId(wifiDataId);
  if (!targetId) {
    return { duplicate: false, source: '', sourceKey: '', record: null, status: '', completed: false };
  }

  const requestFn = options.requestFn || request;
  const results = await Promise.all(
    WIFI_POINT_SOURCES.map((source) => findWifiPointDuplicateInSource(targetId, source, requestFn)),
  );
  return results.find((result) => result.duplicate && result.sourceKey === 'xcbj') ||
    results.find((result) => result.duplicate && result.completed) ||
    results.find((result) => result.duplicate) || {
    duplicate: false,
    source: '',
    sourceKey: '',
    record: null,
    status: '',
    completed: false,
  };
}

function getWifiPointDuplicateMessage(wifiDataId, result = {}) {
  const pointId = normalizeWifiDataId(wifiDataId);
  if (result.completed) return `点位ID ${pointId} 已完结，不允许再次提交`;
  return `点位ID ${pointId} 已在${result.source || '其他'}工单中，不允许重复提交`;
}

module.exports = {
  WIFI_POINT_SOURCES,
  checkWifiPointDuplicate,
  findWifiPointDuplicateInSource,
  getWifiDataId,
  getWifiPointDuplicateMessage,
  getWorkOrderStatus,
  isCompletedWorkOrder,
  normalizeWifiDataId,
};
