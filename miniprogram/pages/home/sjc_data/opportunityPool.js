const auth = require('../../../utils/session/auth');
const { request } = require('../../../utils/network/request');
const { filterRecordsCreatedByUser, getCurrentUserPhone } = require('../../../utils/workOrder/workOrderOwnership');
const {
  WIFI_POINT_SOURCES,
  findWifiPointDuplicateInSource,
} = require('../../../utils/workOrder/wifiWorkOrderDuplicateCheck');
const { resolveTaskIdForPoint } = require('../../../utils/workOrder/visitHistory');
const { isActivePoolRecord } = require('../../workorder/wifiTasks');
const ckxsModule = require('./ckxs/index');
const qjglModule = require('./qjgl/index');

const PAGE_SIZE = 50;
const WIFI_DETAIL_CONCURRENCY = 4;
const POOL_MODULES = [ckxsModule, qjglModule];

function text(value) {
  return String(value ?? '').trim();
}

function firstMeaningfulValue(...values) {
  for (let index = 0; index < values.length; index += 1) {
    const value = text(values[index]);
    if (value && value !== '-') return value;
  }
  return '';
}

function rowsFromResponse(data) {
  if (Array.isArray(data?.rows)) return data.rows;
  if (Array.isArray(data?.data?.rows)) return data.data.rows;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data)) return data;
  return [];
}

function totalFromResponse(data, fallback) {
  const total = Number(data?.total ?? data?.data?.total);
  return Number.isFinite(total) ? total : fallback;
}

function getDataObject(data) {
  if (!data) return null;
  if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) return data.data;
  if (typeof data === 'object' && !Array.isArray(data)) return data;
  return null;
}

function formatDateTime(value) {
  const source = text(value);
  return source ? source.replace('T', ' ').slice(0, 19) : '-';
}

async function mapWithConcurrency(items, limit, mapper) {
  const sourceItems = Array.isArray(items) ? items : [];
  if (!sourceItems.length) return [];

  const results = new Array(sourceItems.length);
  const workerCount = Math.max(1, Math.min(Number(limit) || 1, sourceItems.length));
  let cursor = 0;

  const worker = () => {
    const currentIndex = cursor;
    cursor += 1;
    if (currentIndex >= sourceItems.length) return Promise.resolve();

    return Promise.resolve(mapper(sourceItems[currentIndex], currentIndex)).then((result) => {
      results[currentIndex] = result;
      return worker();
    });
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function getWifiData(record = {}) {
  return record.sc_wifi_data || record.wifi_data || record.wifiData || {};
}

function getValue(record, wifiData, keys) {
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const value = record?.[key] ?? wifiData?.[key];
    if (value !== undefined && value !== null && text(value)) return text(value);
  }
  return '';
}

function getModule(type) {
  return POOL_MODULES.find((item) => item.key === type) || ckxsModule;
}

function getAreaCode(record, wifiData) {
  const source = getValue(record, wifiData, [
    'task_area_code',
    'taskAreaCode',
    'area_code',
    'areaCode',
    'task_no',
    'taskNo',
  ]);
  const matched = source.match(/RE\d+/i);
  return matched ? matched[0].toUpperCase() : source || '未编号';
}

function getOperationTitle(record, wifiData) {
  const source = getValue(record, wifiData, [
    'operation_name',
    'operationName',
    'task_name',
    'taskName',
  ]);
  if (!source) return '驱虎打狼作战';
  return source.replace(/[-_\s]*RE\d+.*/i, '').trim() || '驱虎打狼作战';
}

function getWorkOrderStatusClass(status) {
  const value = text(status);
  if (/已拒绝|已驳回|重复拒绝/.test(value)) return 'rejected';
  if (/待管理员审批|处理中|审核中/.test(value)) return 'processing';
  if (/待处理|待审核/.test(value)) return 'pending';
  if (value === '已蓄水') return 'reserved';
  if (value === '已弃降') return 'discarded';
  if (/已通过|已完结|已完成/.test(value)) return 'completed';
  return 'default';
}

function getOpportunityDisplayStatus(moduleConfig, backendStatus) {
  const status = text(backendStatus);
  const isApproved = status === '已通过';
  if (moduleConfig.key === 'water-storage' && (isApproved || status === '已蓄水')) {
    return '已蓄水';
  }
  if (moduleConfig.key === 'discard-drop' && (isApproved || status === '已弃降')) {
    return '已弃降';
  }
  return status || moduleConfig.title;
}

function normalizeOpportunity(moduleConfig, record = {}) {
  const wifiData = getWifiData(record);
  const wifiDataId = text(record.wifi_data_id ?? record.wifiDataId ?? wifiData.id);
  const isWaterStorage = moduleConfig.key === 'water-storage';
  const customerName = isWaterStorage
    ? text(record.contact_name || record.customer_name)
    : text(record.customer_name || record.contact_name);
  const phone = isWaterStorage
    ? text(record.contact_phone || record.remote_number)
    : text(record.remote_number || record.contact_phone);
  const address = isWaterStorage
    ? text(record.contact_address || record.address)
    : text(record.address || record.contact_address);
  const placeName = getValue(record, wifiData, [
    'place_name',
    'placeName',
    'poi_name',
    'poiName',
    'village_name',
    'villageName',
  ]);
  const groupTitle = getOperationTitle(record, wifiData);
  const areaCode = getAreaCode(record, wifiData);
  const taskId = getValue(record, wifiData, [
    'task_id',
    'taskId',
    'wifi_task_id',
    'wifiTaskId',
  ]);
  const createdAt = formatDateTime(record.create_time || record.created_at || record.update_time);
  const backendWorkOrderStatus = text(record.work_order_status ?? record.workOrderStatus);
  const workOrderStatus = getOpportunityDisplayStatus(moduleConfig, backendWorkOrderStatus);

  return {
    id: `${moduleConfig.key}-${text(record.id) || wifiDataId || 'unknown'}`,
    recordId: text(record.id),
    type: moduleConfig.key,
    typeLabel: moduleConfig.title,
    listTitle: moduleConfig.listTitle,
    sourceType: 'wifi-task',
    pointId: wifiDataId,
    taskId,
    dataId: wifiDataId,
    wifiDataId,
    groupTitle,
    operationTitle: groupTitle,
    areaCode,
    areaTitle: `作战区: ${areaCode}`,
    title: placeName || address || '地点识别中',
    placeName: placeName || address || '地点识别中',
    customerName: customerName || '-',
    phone: phone || '-',
    address: address || getValue(record, wifiData, ['site_address', 'siteAddress']) || '-',
    district: getValue(record, wifiData, ['district']) || '-',
    city: getValue(record, wifiData, ['city']) || '-',
    serviceCenter: getValue(record, wifiData, ['service_center', 'serviceCenter']) || '-',
    longitude: getValue(record, wifiData, ['longitude', 'lng', 'lon']) || '-',
    latitude: getValue(record, wifiData, ['latitude', 'lat']) || '-',
    wifiOperator: getValue(record, wifiData, ['wifi_operator', 'wifiOperator']) || '-',
    wifiMac: getValue(record, wifiData, ['wifi_mac', 'wifiMac']) || '-',
    gridId: getValue(record, wifiData, ['grid_id', 'gridId']) || '-',
    microGridId: getValue(record, wifiData, ['micro_grid_id', 'microGridId']) || '-',
    concentrationPeriod: firstMeaningfulValue(
      record.wifi_data?.concentration_period, record.wifi_data?.concentrationPeriod,
      record.concentration_period, record.concentrationPeriod,
      wifiData.concentration_period, wifiData.concentrationPeriod,
    ),
    taskCreatedAt: createdAt,
    createdAt,
    statusLabel: workOrderStatus,
    statusClass: moduleConfig.statusClass,
    workOrderStatus,
    backendWorkOrderStatus,
    workOrderStatusClass: getWorkOrderStatusClass(workOrderStatus),
    rawRecord: {
      ...record,
      work_order_status: workOrderStatus,
    },
    pointDetail: wifiData,
    sortValue:
      Date.parse(record.update_time || record.updateTime || record.create_time || '') ||
      Number(record.id) ||
      0,
  };
}

async function fetchAllPersonalRecords(moduleConfig) {
  let userInfo = auth.getUserInfo() || {};
  if (!getCurrentUserPhone(userInfo)) userInfo = (await auth.fetchMe()) || userInfo;
  const submitterPhone = getCurrentUserPhone(userInfo);
  if (!submitterPhone) throw new Error('当前账号缺少手机号，无法加载商机池');

  const fetchPage = async (pageNum, collected) => {
    const res = await request({
      url: moduleConfig.endpoint,
      method: 'GET',
      data: {
        submitter_phone: submitterPhone,
        page_num: pageNum,
        page_size: PAGE_SIZE,
      },
    });
    if (res.statusCode !== 200) {
      throw new Error(res?.data?.msg || res?.data?.detail || `${moduleConfig.title}工单加载失败`);
    }
    const pageRows = filterRecordsCreatedByUser(rowsFromResponse(res.data), userInfo);
    const nextRows = collected.concat(pageRows);
    const total = totalFromResponse(res.data, nextRows.length);
    if (!pageRows.length || nextRows.length >= total || pageRows.length < PAGE_SIZE) {
      return nextRows;
    }
    return fetchPage(pageNum + 1, nextRows);
  };

  return fetchPage(1, []);
}

async function fetchWifiPointDetail(wifiDataId, requestFn = request) {
  if (!wifiDataId) return null;
  const res = await requestFn({
    url: `/sc_wifi_tasklist/point/${encodeURIComponent(String(wifiDataId))}`,
    method: 'GET',
  });
  if (res.statusCode !== 200) return null;
  return getDataObject(res.data);
}

async function enrichOpportunityRows(rows) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  const detailsById = {};
  const seenIds = {};
  const wifiDataIds = sourceRows
    .map((record) => text(record.wifi_data_id ?? record.wifiDataId ?? getWifiData(record).id))
    .filter((wifiDataId) => {
      if (!wifiDataId || seenIds[wifiDataId]) return false;
      seenIds[wifiDataId] = true;
      return true;
    });

  await mapWithConcurrency(wifiDataIds, WIFI_DETAIL_CONCURRENCY, async (wifiDataId) => {
    const detail = await fetchWifiPointDetail(wifiDataId).catch(() => null);
    if (detail) detailsById[wifiDataId] = detail;
  });

  return sourceRows.map((record) => {
    const wifiDataId = text(record.wifi_data_id ?? record.wifiDataId ?? getWifiData(record).id);
    const detail = detailsById[wifiDataId];
    return detail ? { ...record, wifi_data: { ...getWifiData(record), ...detail } } : record;
  });
}

function isBackendPointCompleted(record = {}) {
  const wifiData = getWifiData(record);
  const pointStatus = text(
    wifiData.task_status ??
    wifiData.taskStatus ??
    wifiData.point_status ??
    wifiData.pointStatus ??
    wifiData.status,
  );
  return /已完成|已完结|已办结|闭环/.test(pointStatus);
}

function isSuccessfulResponse(res, allowedStatusCodes = [200, 201]) {
  const responseCode = Number(res?.data?.code);
  return allowedStatusCodes.includes(res?.statusCode) &&
    res?.data?.success !== false &&
    (!Number.isFinite(responseCode) || responseCode === 0 || responseCode === 200);
}

async function removeConvertedSourceRecord(moduleConfig, recordId, requestFn) {
  try {
    const deleteRes = await requestFn({
      url: moduleConfig.getDetailUrl(recordId),
      method: 'DELETE',
    });
    if (isSuccessfulResponse(deleteRes, [200, 204])) {
      return { removed: true, archived: false };
    }
  } catch (error) {
    // 继续尝试把来源记录归档，避免已创建现场办结后仍留在商机池。
  }

  // 删除失败时至少把原记录归档为已完结，避免它继续出现在商机池并被再次转换。
  const archiveRes = await requestFn({
    url: moduleConfig.getDetailUrl(recordId),
    method: 'PUT',
    data: { work_order_status: '已完结' },
  });
  if (isSuccessfulResponse(archiveRes)) return { removed: false, archived: true };
  throw new Error('现场办结已创建，但原商机记录清理失败，请联系管理员');
}

async function cleanupBackendCompletedOpportunityRows(moduleConfig, rows, requestFn = request) {
  const cleanupResults = await mapWithConcurrency(rows, WIFI_DETAIL_CONCURRENCY, async (record) => {
    if (!isBackendPointCompleted(record)) return { record, cleaned: false };
    const recordId = text(record.id);
    if (!recordId) return { record, cleaned: false };
    try {
      await removeConvertedSourceRecord(moduleConfig, recordId, requestFn);
      return { record, cleaned: true };
    } catch (error) {
      return { record, cleaned: false };
    }
  });
  return cleanupResults.filter((item) => !item.cleaned).map((item) => item.record);
}

async function fetchModuleRecords(moduleConfig) {
  const rows = await fetchAllPersonalRecords(moduleConfig);
  const activeRows = rows.filter(isActivePoolRecord);
  const enrichedRows = await enrichOpportunityRows(activeRows);
  const remainingRows = await cleanupBackendCompletedOpportunityRows(moduleConfig, enrichedRows);
  return remainingRows.map((record) => normalizeOpportunity(moduleConfig, record));
}

async function fetchOpportunityPool() {
  const moduleRows = await Promise.all(POOL_MODULES.map(fetchModuleRecords));
  return moduleRows
    .reduce((allRows, rows) => allRows.concat(rows), [])
    .sort((left, right) => right.sortValue - left.sortValue);
}

async function fetchOpportunityDetail(item = {}) {
  const moduleConfig = getModule(item.type);
  const businessRequest = item.recordId
    ? request({ url: moduleConfig.getDetailUrl(item.recordId), method: 'GET' })
      .then((res) => (res.statusCode === 200 ? getDataObject(res.data) : null))
      .catch(() => null)
    : Promise.resolve(null);
  const pointRequest = fetchWifiPointDetail(item.wifiDataId).catch(() => null);
  const [businessDetail, pointDetail] = await Promise.all([businessRequest, pointRequest]);
  const mergedRecord = {
    ...(item.rawRecord || {}),
    ...(businessDetail || {}),
    wifi_data: {
      ...(item.pointDetail || {}),
      ...(pointDetail || {}),
    },
  };
  return {
    ...normalizeOpportunity(moduleConfig, mergedRecord),
    distanceLabel: item.distanceLabel || '',
    placeName: item.placeName,
    title: item.title,
  };
}

function buildOnsiteCompletionPayload(item = {}) {
  const rawRecord = item.rawRecord || {};
  const isWaterStorage = item.type === 'water-storage';
  const wifiDataId = Number(item.wifiDataId || item.pointId || rawRecord.wifi_data_id);
  const customerName = isWaterStorage
    ? firstMeaningfulValue(rawRecord.contact_name, item.customerName, rawRecord.customer_name)
    : firstMeaningfulValue(rawRecord.customer_name, item.customerName, rawRecord.contact_name);
  const localNumber = isWaterStorage
    ? ''
    : firstMeaningfulValue(rawRecord.local_number, rawRecord.localNumber);
  const remoteNumber = isWaterStorage
    ? ''
    : firstMeaningfulValue(rawRecord.remote_number, rawRecord.remoteNumber);
  const phoneNumber = isWaterStorage
    ? firstMeaningfulValue(
      rawRecord.contact_phone,
      item.phone,
      rawRecord.phone_number,
      rawRecord.remote_number,
    )
    : `${remoteNumber}/${localNumber}`;
  const siteAddress = isWaterStorage
    ? firstMeaningfulValue(
      rawRecord.contact_address,
      item.address,
      rawRecord.address,
      item.placeName,
      item.title,
    )
    : firstMeaningfulValue(
      rawRecord.address,
      item.address,
      rawRecord.contact_address,
      item.placeName,
      item.title,
    );

  if (!Number.isInteger(wifiDataId) || wifiDataId <= 0) {
    throw new Error('缺少关联的WiFi数据');
  }
  if (!customerName) throw new Error('缺少客户姓名，无法现场办结');
  if (isWaterStorage && !/^1\d{10}$/.test(phoneNumber)) {
    throw new Error('客户手机号不完整，无法现场办结');
  }
  if (!isWaterStorage && (!/^1\d{10}$/.test(remoteNumber) || !/^1\d{10}$/.test(localNumber))) {
    throw new Error('弃降工单缺少完整的异网号码或本网号码，无法现场办结');
  }

  return {
    customer_name: customerName,
    phone_number: phoneNumber,
    wifi_data_id: wifiDataId,
    site_address: siteAddress,
  };
}

async function appendOnsiteCompletionProgress(item, requestFn) {
  const pointId = text(item.wifiDataId || item.pointId || item.rawRecord?.wifi_data_id);
  if (!pointId) return false;

  let taskId = text(item.taskId || item.rawRecord?.task_id || item.rawRecord?.wifi_task_id);
  if (!taskId) {
    try {
      taskId = await resolveTaskIdForPoint(pointId, { requestFn });
    } catch (error) {
      return false;
    }
  }
  if (!taskId) return false;

  let visitCount = '第一次';
  try {
    const getRes = await requestFn({
      url: `/task_progress_detail/${encodeURIComponent(taskId)}`,
      method: 'GET',
    });
    const progress = getRes?.data?.data || {};
    const pointProgress = progress[pointId] || {};
    if (Object.values(pointProgress).some((status) => /已完成|已完结|闭环/.test(text(status)))) {
      return true;
    }
    const countMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    const countLabels = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const maxCount = Object.keys(pointProgress).reduce((currentMax, key) => {
      const matched = key.match(/^第([一二三四五六七八九]+)次$/);
      return matched ? Math.max(currentMax, countMap[matched[1]] || 0) : currentMax;
    }, 0);
    if (maxCount > 0) visitCount = `第${countLabels[maxCount + 1] || String(maxCount + 1)}次`;
  } catch (error) {
    // 与现场办结保持一致：历史进度读取失败时仍按第一次追加，不阻塞主流程。
  }

  try {
    const postRes = await requestFn({
      url: `/task_progress_detail/${encodeURIComponent(taskId)}`,
      method: 'POST',
      data: {
        point_id: pointId,
        visit_count: visitCount,
        visit_status: '已完成',
      },
    });
    return isSuccessfulResponse(postRes);
  } catch (error) {
    return false;
  }
}

async function confirmBackendPointCompleted(item, requestFn) {
  const pointId = text(item.wifiDataId || item.pointId || item.rawRecord?.wifi_data_id);
  if (!pointId) return false;
  try {
    const pointDetail = await fetchWifiPointDetail(pointId, requestFn);
    return isBackendPointCompleted({ wifi_data: pointDetail || {} });
  } catch (error) {
    return false;
  }
}

async function convertOpportunityToOnsiteCompletion(item = {}, options = {}) {
  const moduleConfig = getModule(item.type);
  const recordId = text(item.recordId);
  if (!recordId) throw new Error('缺少商机工单编号');
  const requestFn = options.requestFn || request;
  const onsitePayload = buildOnsiteCompletionPayload(item);
  const onsiteSource = WIFI_POINT_SOURCES.find((source) => source.key === 'xcbj');
  const existingOnsite = await findWifiPointDuplicateInSource(
    onsitePayload.wifi_data_id,
    onsiteSource,
    requestFn,
  );

  let onsiteRecord = existingOnsite.record;
  if (!existingOnsite.duplicate) {
    const onsiteRes = await requestFn({
      url: '/sc_xcbj/',
      method: 'POST',
      data: onsitePayload,
    });
    if (!isSuccessfulResponse(onsiteRes)) {
      throw new Error(onsiteRes?.data?.msg || onsiteRes?.data?.detail || '现场办结创建失败');
    }
    onsiteRecord = getDataObject(onsiteRes.data) || onsiteRes.data || null;
  }

  const progressUpdated = await appendOnsiteCompletionProgress(item, requestFn);
  if (!progressUpdated) {
    throw new Error('现场办结已创建，但任务进度更新失败，请稍后重试转换');
  }
  const backendPointCompleted = await confirmBackendPointCompleted(item, requestFn);
  if (!backendPointCompleted) {
    throw new Error('现场办结已创建，但后端点位尚未变为已完结，原商机工单已保留，请稍后重试');
  }
  const sourceCleanup = await removeConvertedSourceRecord(moduleConfig, recordId, requestFn);
  return {
    onsiteRecord,
    onsiteCreated: !existingOnsite.duplicate,
    sourceCleanup,
    progressUpdated,
    backendPointCompleted,
  };
}

module.exports = {
  POOL_MODULES,
  appendOnsiteCompletionProgress,
  buildOnsiteCompletionPayload,
  cleanupBackendCompletedOpportunityRows,
  confirmBackendPointCompleted,
  convertOpportunityToOnsiteCompletion,
  fetchOpportunityDetail,
  fetchOpportunityPool,
  isBackendPointCompleted,
  normalizeOpportunity,
};
