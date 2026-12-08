const { request } = require('../network/request');
const { formatVisitTime, parseVisitTime } = require('./visitHistoryTimes');

const TASK_PAGE_SIZE = 100;
const taskIdByPointId = new Map();
let taskIndexPromise = null;

function text(value) {
  return String(value ?? '').trim();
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

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function getTaskId(task = {}) {
  return text(task.id ?? task.row_id ?? task.rowId ?? task.task_id ?? task.taskId);
}

function getTaskPointIds(task = {}) {
  const candidates = [
    task.point_details,
    task.pointDetails,
    task.point_coords,
    task.pointCoords,
    task.points,
    task.point_ids,
    task.pointIds,
  ];
  const ids = [];
  candidates.forEach((candidate) => {
    parseArray(candidate).forEach((point) => {
      const id = typeof point === 'object'
        ? point?.id ?? point?.point_id ?? point?.pointId ?? point?.row_id ?? point?.rowId
        : point;
      const normalizedId = text(id);
      if (normalizedId) ids.push(normalizedId);
    });
  });
  return Array.from(new Set(ids));
}

function indexTaskPoints(tasks) {
  (Array.isArray(tasks) ? tasks : []).forEach((task) => {
    const taskId = getTaskId(task);
    if (!taskId) return;
    getTaskPointIds(task).forEach((pointId) => {
      taskIdByPointId.set(pointId, taskId);
    });
  });
}

async function buildTaskPointIndex(requestFn) {
  const fetchPage = async (pageNum, loadedCount) => {
    const response = await requestFn({
      url: '/sc_wifi_tasklist/',
      method: 'GET',
      data: { page_num: pageNum, page_size: TASK_PAGE_SIZE },
    });
    if (response?.statusCode !== 200) {
      throw new Error(response?.data?.msg || response?.data?.detail || '任务列表加载失败');
    }
    const rows = rowsFromResponse(response.data);
    indexTaskPoints(rows);
    const nextLoadedCount = loadedCount + rows.length;
    const total = totalFromResponse(response.data, nextLoadedCount);
    if (rows.length > 0 && nextLoadedCount < total) {
      return fetchPage(pageNum + 1, nextLoadedCount);
    }
    return taskIdByPointId;
  };
  return fetchPage(1, 0);
}

async function resolveTaskIdForPoint(pointId, options = {}) {
  const normalizedPointId = text(pointId);
  if (!normalizedPointId) return '';
  if (taskIdByPointId.has(normalizedPointId)) {
    return taskIdByPointId.get(normalizedPointId);
  }

  const requestFn = options.requestFn || request;
  if (options.requestFn) {
    await buildTaskPointIndex(requestFn);
  } else {
    if (!taskIndexPromise) {
      taskIndexPromise = buildTaskPointIndex(requestFn).finally(() => {
        taskIndexPromise = null;
      });
    }
    await taskIndexPromise;
  }
  return taskIdByPointId.get(normalizedPointId) || '';
}

const CHINESE_DIGITS = {
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function getVisitOrder(visitCount) {
  const value = text(visitCount);
  const arabicMatch = value.match(/第\s*(\d+)\s*次/);
  if (arabicMatch) return Number(arabicMatch[1]);
  const chineseMatch = value.match(/第([一二三四五六七八九十]+)次/);
  if (!chineseMatch) return Number.MAX_SAFE_INTEGER;
  const digits = chineseMatch[1];
  if (digits === '十') return 10;
  if (digits.startsWith('十')) return 10 + (CHINESE_DIGITS[digits[1]] || 0);
  if (digits.endsWith('十')) return (CHINESE_DIGITS[digits[0]] || 0) * 10;
  if (digits.includes('十')) {
    return (CHINESE_DIGITS[digits[0]] || 0) * 10 + (CHINESE_DIGITS[digits[2]] || 0);
  }
  return CHINESE_DIGITS[digits] || Number.MAX_SAFE_INTEGER;
}

function getVisitStatusClass(status) {
  const value = text(status);
  if (/拒绝|驳回|失败/.test(value)) return 'danger';
  if (/不在家|未完成|待/.test(value)) return 'warning';
  if (/蓄水/.test(value)) return 'reserved';
  if (/完成|完结|办结|弃降/.test(value)) return 'success';
  return 'default';
}

function getVisitStatus(visit) {
  return text(typeof visit === 'object'
    ? visit?.visit_status ?? visit?.visitStatus ?? visit?.status : visit);
}

function getLatestNotAtHomeVisitTime(progress, pointId) {
  const visits = progress?.[text(pointId)];
  if (!visits || typeof visits !== 'object' || Array.isArray(visits)) return '';
  let latest = null;
  Object.values(visits).forEach((visit) => {
    if (!getVisitStatus(visit).startsWith('不在家')) return;
    const time = parseVisitTime(visit?.visit_time ?? visit?.visitTime);
    if (time && (!latest || time.getTime() > latest.getTime())) latest = time;
  });
  return formatVisitTime(latest);
}

function normalizeVisitHistory(progress, pointId) {
  const normalizedPointId = text(pointId);
  const pointProgress = progress?.[normalizedPointId] || {};
  if (!pointProgress || typeof pointProgress !== 'object' || Array.isArray(pointProgress)) {
    return [];
  }
  return Object.entries(pointProgress)
    .map(([visitCount, rawStatus], index) => {
      const visitStatus = getVisitStatus(rawStatus);
      const serverTime = typeof rawStatus === 'object'
        ? rawStatus?.visit_time ?? rawStatus?.visitTime : '';
      const visitTime = formatVisitTime(serverTime);
      return {
        id: `${normalizedPointId}-${visitCount}-${index}`,
        visitCount: text(visitCount) || `第${index + 1}次`,
        visitStatus: visitStatus || '未记录状态',
        visitTime,
        statusClass: getVisitStatusClass(visitStatus),
        order: getVisitOrder(visitCount),
      };
    })
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id, 'zh-CN'));
}

async function fetchTaskVisitProgress(taskId, options = {}) {
  const requestFn = options.requestFn || request;
  const response = await requestFn({
    url: `/sc_wifi_tasklist/${encodeURIComponent(taskId)}/progress?include_time=true`,
    method: 'GET',
  });
  const body = response?.data;
  if (response?.statusCode !== 200 || (body?.code !== undefined && Number(body.code) !== 200)) {
    throw new Error(body?.msg || body?.detail || '历史触客记录加载失败');
  }
  return body?.data ?? body ?? {};
}

async function fetchPointVisitHistory(params = {}, options = {}) {
  const pointId = text(
    params.pointId ?? params.point_id ?? params.wifiDataId ?? params.wifi_data_id,
  );
  if (!pointId) return { taskId: '', pointId: '', items: [] };
  const requestFn = options.requestFn || request;
  const explicitTaskId = text(
    params.taskId ?? params.task_id ?? params.wifiTaskId ?? params.wifi_task_id,
  );
  const taskId = explicitTaskId || await resolveTaskIdForPoint(
    pointId,
    options.requestFn ? { requestFn } : {},
  );
  if (!taskId) throw new Error('未找到该点位所属任务');

  taskIdByPointId.set(pointId, taskId);
  const progress = await fetchTaskVisitProgress(taskId, { requestFn });
  return {
    taskId,
    pointId,
    items: normalizeVisitHistory(progress, pointId),
    latestNotAtHomeTime: getLatestNotAtHomeVisitTime(progress, pointId),
  };
}

function clearVisitHistoryTaskCache() {
  taskIdByPointId.clear();
  taskIndexPromise = null;
}

module.exports = {
  clearVisitHistoryTaskCache,
  fetchPointVisitHistory,
  fetchTaskVisitProgress,
  getLatestNotAtHomeVisitTime,
  getTaskPointIds,
  getVisitOrder,
  getVisitStatusClass,
  normalizeVisitHistory,
  resolveTaskIdForPoint,
};
