function normalizeText(value) {
  return String(value || '').trim();
}

function toLocalChinaTime(value) {
  if (!value) return '';
  const str = String(value).trim();
  if (!str) return '';
  const date = new Date(str.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return str;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function normalizeComparable(value) {
  return normalizeText(value).toLowerCase();
}

function toNumberOrText(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : value;
}

function normalizePoint(point, index) {
  if (!point || typeof point !== 'object') return null;

  const rawLatitude = point.latitude ?? point.lat ?? point.y;
  const rawLongitude = point.longitude ?? point.lng ?? point.lon ?? point.x;
  if ([rawLatitude, rawLongitude].some((value) => (
    (typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === ''
  ))) return null;
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const rawId = point.id ?? point.point_id ?? point.pointId ?? point.row_id ?? point.rowId;

  return {
    ...point,
    id: rawId === undefined || rawId === null || rawId === '' ? index + 1 : toNumberOrText(rawId),
    latitude,
    longitude,
  };
}

function extractPointArray(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];

  const candidates = [
    value.point_coords,
    value.points,
    value.pointList,
    value.point_list,
    value.coordinates,
    value.coords,
    value.items,
    value.rows,
    value.data,
    value.list,
  ];

  for (let i = 0; i < candidates.length; i += 1) {
    if (Array.isArray(candidates[i])) return candidates[i];
  }

  return [];
}

function parsePointCoords(raw) {
  if (raw === undefined || raw === null || raw === '') return [];

  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch (e) {
      return [];
    }
  }

  return extractPointArray(value)
    .map((point, index) => normalizePoint(point, index))
    .filter(Boolean);
}

function getCurrentUserIdentifiers(userInfo = {}) {
  const user = userInfo || {};
  const phone = normalizeComparable(
    user.phonenumber || user.phone || user.phoneNumber || user.mobile || user.mobile_phone,
  );
  const accountCandidates = [
    user.login_no,
    user.loginNo,
    user.username,
    user.user_name,
    user.userName,
    user.account,
    user.login_name,
  ]
    .map(normalizeComparable)
    .filter(Boolean);
  const accounts = Array.from(new Set(accountCandidates));
  const account = accounts[0] || '';
  const name = normalizeComparable(
    user.real_name || user.realName || user.name || user.nick_name || user.nickname,
  );

  return { phone, account, accounts, name };
}

function taskMatchesCurrentUser(task = {}, userInfo = {}, options = {}) {
  const identifiers = getCurrentUserIdentifiers(userInfo);
  const assignedPhone = normalizeComparable(
    task.assigned_user_phone || task.assignedUserPhone || task.assignee_phone,
  );
  const assignedAccount = normalizeComparable(
    task.assigned_user_account || task.assignedUserAccount || task.assignee_account,
  );
  const assignedName = normalizeComparable(
    task.assigned_user_name || task.assignedUserName || task.assignee_name,
  );
  const hasAssignedFields = Boolean(assignedPhone || assignedAccount || assignedName);

  if (!hasAssignedFields) return Boolean(options.allowMissingAssignee);

  return Boolean(
    (assignedPhone && identifiers.phone && assignedPhone === identifiers.phone) ||
      (assignedAccount &&
        (identifiers.accounts || [identifiers.account]).includes(assignedAccount)) ||
      (assignedName && identifiers.name && assignedName === identifiers.name),
  );
}

function getWifiTaskTabKey(status) {
  const text = normalizeText(status);
  if (/退回|驳回|拒绝/.test(text)) return 'returned';
  if (/完成|已完成|完结|闭环/.test(text)) return 'done';
  return 'todo';
}

function getCkxsWorkorderState(status) {
  const ckxsStatus = normalizeText(status);
  if (/已通过|已完成|已完结/.test(ckxsStatus)) {
    return {
      statusLabel: '已完结',
      statusClass: 'done',
      wifiTaskStatus: '已完结',
    };
  }
  if (/已拒绝|已驳回|退回/.test(ckxsStatus)) {
    return {
      statusLabel: '已退回',
      statusClass: 'returned',
      // The database uses "进行中"; the mini program presents this record in the returned tab.
      wifiTaskStatus: '进行中',
    };
  }
  return {
    statusLabel: '任务进行中',
    statusClass: 'todo',
    wifiTaskStatus: '进行中',
  };
}

function getRecordSortValue(record = {}) {
  const time = Date.parse(record.update_time || record.updateTime || record.create_time || record.createTime || '');
  if (Number.isFinite(time)) return time;
  const id = Number(record.id);
  return Number.isFinite(id) ? id : 0;
}

function getLatestCkxsRecordsByWifiDataId(records) {
  const latestByWifiDataId = {};
  (Array.isArray(records) ? records : []).forEach((record) => {
    const wifiDataId = normalizeText(record?.wifi_data_id ?? record?.wifiDataId);
    if (!wifiDataId) return;

    const existing = latestByWifiDataId[wifiDataId];
    if (!existing || getRecordSortValue(record) >= getRecordSortValue(existing)) {
      latestByWifiDataId[wifiDataId] = record;
    }
  });
  return latestByWifiDataId;
}

function getPoolRecordStatus(record = {}) {
  return normalizeText(
    record.work_order_status ??
      record.workOrderStatus ??
      record.status ??
      record.audit_status ??
      record.auditStatus,
  );
}

function isRejectedPoolRecord(record = {}) {
  return /已拒绝|已驳回|拒绝|驳回|退回/.test(getPoolRecordStatus(record));
}

function isCompletedPoolRecord(record = {}) {
  return /已完成|已完结|完成|完结|闭环/.test(getPoolRecordStatus(record));
}

function isActivePoolRecord(record = {}) {
  return !isRejectedPoolRecord(record) && !isCompletedPoolRecord(record);
}

function getLatestPoolRecordsByWifiDataId(ckxsRecords, qjglRecords) {
  const latestByWifiDataId = {};
  [
    { records: ckxsRecords, recordType: 'ckxs' },
    { records: qjglRecords, recordType: 'qjgl' },
  ].forEach(({ records, recordType }) => {
    (Array.isArray(records) ? records : []).forEach((record) => {
      const wifiDataId = normalizeText(record?.wifi_data_id ?? record?.wifiDataId);
      if (!wifiDataId) return;

      const existing = latestByWifiDataId[wifiDataId];
      if (!existing || getRecordSortValue(record) >= getRecordSortValue(existing.record)) {
        latestByWifiDataId[wifiDataId] = { record, recordType };
      }
    });
  });
  return latestByWifiDataId;
}

function getPooledWifiDataIds(ckxsRecords, qjglRecords) {
  const latestByWifiDataId = getLatestPoolRecordsByWifiDataId(ckxsRecords, qjglRecords);
  return new Set(
    Object.keys(latestByWifiDataId).filter(
      (wifiDataId) => isActivePoolRecord(latestByWifiDataId[wifiDataId].record),
    ),
  );
}

function excludePooledWifiWorkorders(workorders, ckxsRecords, qjglRecords) {
  const pooledWifiDataIds = getPooledWifiDataIds(ckxsRecords, qjglRecords);
  return (Array.isArray(workorders) ? workorders : []).filter((workorder) => {
    const wifiDataId = normalizeText(workorder.pointId ?? workorder.dataId);
    return !wifiDataId || !pooledWifiDataIds.has(wifiDataId);
  });
}

function applyCkxsStatusToWifiWorkorders(workorders, ckxsRecords) {
  const latestByWifiDataId = getLatestCkxsRecordsByWifiDataId(ckxsRecords);
  return (Array.isArray(workorders) ? workorders : []).map((workorder) => {
    const wifiDataId = normalizeText(workorder.pointId ?? workorder.dataId);
    const ckxsRecord = latestByWifiDataId[wifiDataId];
    if (!ckxsRecord) return workorder;

    const ckxsWorkOrderStatus = normalizeText(
      ckxsRecord.work_order_status ?? ckxsRecord.workOrderStatus,
    );
    const nextState = getCkxsWorkorderState(ckxsWorkOrderStatus);
    return {
      ...workorder,
      ...nextState,
      ckxsRecordId: normalizeText(ckxsRecord.id),
      ckxsWorkOrderStatus,
    };
  });
}

function applyOpportunityPoolStatusToWifiWorkorders(workorders, ckxsRecords, qjglRecords) {
  const latestByWifiDataId = getLatestPoolRecordsByWifiDataId(ckxsRecords, qjglRecords);
  return (Array.isArray(workorders) ? workorders : []).map((workorder) => {
    const wifiDataId = normalizeText(workorder.pointId ?? workorder.dataId);
    const pooledRecord = latestByWifiDataId[wifiDataId];
    if (!pooledRecord) return workorder;

    const poolRecordId = normalizeText(pooledRecord.record.id);
    const poolRecordType = pooledRecord.recordType;
    const poolWorkOrderStatus = getPoolRecordStatus(pooledRecord.record);
    if (isCompletedPoolRecord(pooledRecord.record)) {
      return {
        ...workorder,
        statusLabel: '已完结',
        statusClass: 'done',
        wifiTaskStatus: '已完结',
        poolRecordId,
        poolRecordType,
        poolRecordKey: `${poolRecordType}-${poolRecordId}`,
        poolWorkOrderStatus,
      };
    }
    if (!isRejectedPoolRecord(pooledRecord.record)) return workorder;

    return {
      ...workorder,
      statusLabel: '已退回',
      statusClass: 'returned',
      wifiTaskStatus: '进行中',
      poolRecordId,
      poolRecordType,
      poolRecordKey: `${poolRecordType}-${poolRecordId}`,
      poolWorkOrderStatus,
      ckxsRecordId: poolRecordType === 'ckxs' ? poolRecordId : '',
      qjglRecordId: poolRecordType === 'qjgl' ? poolRecordId : '',
    };
  });
}

function buildCoordinateDesc(point) {
  return `经度 ${point.longitude}，纬度 ${point.latitude}`;
}

function getTaskId(task = {}) {
  return task.id ?? task.row_id ?? task.rowId ?? task.task_id ?? task.taskId;
}

function getTaskAreaCode(task = {}) {
  const rawText = normalizeText(
    task.task_area_code ||
      task.taskAreaCode ||
      task.area_code ||
      task.areaCode ||
      task.task_no ||
      task.taskNo ||
      task.task_name ||
      task.taskName ||
      getTaskId(task),
  );
  const matched = rawText.match(/RE\d+/i);
  return matched ? matched[0].toUpperCase() : rawText || '未编号';
}

function getTaskOperationTitle(task = {}) {
  const rawName = normalizeText(
    task.operation_name || task.operationName || task.task_name || task.taskName,
  );
  if (!rawName) return '驱虎打狼作战';
  const withoutAreaCode = rawName.replace(/[-_\s]*RE\d+.*/i, '').trim();
  return withoutAreaCode || '驱虎打狼作战';
}

function getPointText(point = {}, task = {}, keys = []) {
  for (let i = 0; i < keys.length; i += 1) {
    const pointValue = normalizeText(point[keys[i]]);
    if (pointValue) return pointValue;
  }
  for (let i = 0; i < keys.length; i += 1) {
    const taskValue = normalizeText(task[keys[i]]);
    if (taskValue) return taskValue;
  }
  return '';
}

function getTaskPointDetails(task = {}) {
  const details = Array.isArray(task.point_details) ? task.point_details : [];
  if (details.length) {
    return details
      .map((detail, index) => normalizePoint(detail, index))
      .filter(Boolean);
  }

  // 详情接口部分失败时仍保留任务列表自带的点位，避免整张工单卡片消失。
  return parsePointCoords(task.point_coords || task.pointCoords || task.points);
}

function flattenWifiTaskWorkorders(tasks, userInfo, options = {}) {
  const operationAreaIndexMap = {};

  return (Array.isArray(tasks) ? tasks : [])
    .filter((task) => options.skipUserFilter || taskMatchesCurrentUser(task, userInfo))
    .reduce((acc, task) => {
      const points = getTaskPointDetails(task);
      const statusText = normalizeText(task.status) || '待处理';
      const taskId = getTaskId(task);
      const areaCode = getTaskAreaCode(task);
      const serviceCenter = normalizeText(task.service_center || task.serviceCenter) || 'WiFi任务';
      const groupTitle = getTaskOperationTitle(task);
      if (!operationAreaIndexMap[groupTitle]) {
        operationAreaIndexMap[groupTitle] = {};
      }
      if (!operationAreaIndexMap[groupTitle][areaCode]) {
        operationAreaIndexMap[groupTitle][areaCode] =
          Object.keys(operationAreaIndexMap[groupTitle]).length + 1;
      }
      const areaIndex = operationAreaIndexMap[groupTitle][areaCode];
      const areaTitle = `作战区${areaIndex}: ${areaCode}`;

      points.forEach((point, index) => {
        const detail = point;
        const pointStatusText =
          normalizeText(detail.task_status || detail.taskStatus) || statusText;
        const pointStatusClass = getWifiTaskTabKey(pointStatusText);
        const pointStatusLabel = pointStatusClass === 'done' ? '已完结' : pointStatusText;
        const district = getPointText(detail, {}, ['district']);
        const pointServiceCenter =
          getPointText(detail, {}, ['service_center', 'serviceCenter']) || '';
        const wifiOperator = getPointText(detail, {}, ['wifi_operator', 'wifiOperator']);
        const wifiMac = getPointText(detail, {}, ['wifi_mac', 'wifiMac']);
        const gridId = getPointText(detail, {}, ['grid_id', 'gridId']);
        const microGridId = getPointText(detail, {}, ['micro_grid_id', 'microGridId']);
        const concentrationPeriod = getPointText(detail, {}, ['concentration_period', 'concentrationPeriod']);
        const city = getPointText(detail, {}, ['city']);
        const villageId = getPointText(detail, {}, ['village_id', 'villageId']);
        const taskCreatedAt = toLocalChinaTime(task.created_at || task.createdAt);
        const displayTitle = getPointText(detail, {}, ['place_name', 'placeName', 'poi_name', 'poiName']) || '地点识别中';
        const placeName = displayTitle === '地点识别中' ? '' : displayTitle;
        const connectedDevices = detail.connected_devices ?? detail.connectedDevices ?? '';
        const strongestSignal = detail.strongest_signal ?? detail.strongestSignal ?? '';
        const totalSamples = detail.total_samples ?? detail.totalSamples ?? '';
        const poorSamples = detail.poor_samples ?? detail.poorSamples ?? '';
        const poorSampleRatio = detail.poor_sample_ratio ?? detail.poorSampleRatio ?? '';
        acc.push({
          id: `wifi-${taskId || 'task'}-${point.id}-${index}`,
          sourceType: 'wifi-task',
          taskId,
          pointId: point.id,
          pointIndex: index + 1,
          groupTitle,
          operationTitle: groupTitle,
          areaCode,
          areaIndex,
          areaTitle,
          title: displayTitle,
          placeName,
          type: pointServiceCenter,
          desc: buildCoordinateDesc(point),
          meta: pointServiceCenter || district ? `${district} / ${pointServiceCenter}` : `点位ID ${point.id}`,
          district,
          city,
          serviceCenter: pointServiceCenter,
          villageId,
          taskCreatedAt,
          wifiOperator,
          wifiMac,
          gridId,
          microGridId,
          concentrationPeriod,
          connectedDevices,
          strongestSignal,
          totalSamples,
          poorSamples,
          poorSampleRatio,
          statusLabel: pointStatusLabel,
          statusClass: pointStatusClass,
          longitude: point.longitude,
          latitude: point.latitude,
          pointDetail: detail,
          rawTask: task,
        });
      });

      return acc;
    }, []);
}

function groupWorkordersByTab(workorders) {
  const result = { todo: [], done: [], returned: [] };
  (Array.isArray(workorders) ? workorders : []).forEach((item) => {
    const key = result[item.statusClass] ? item.statusClass : 'todo';
    result[key].push(item);
  });
  return result;
}

function getAreaCountLabel(count, statusClass) {
  if (statusClass === 'returned') return `${count} 个任务被驳回`;
  if (statusClass === 'done') return `${count} 个任务已完成`;
  return `${count} 个任务正在进行中`;
}

function workorderMatchesKeyword(item, keyword) {
  const kw = normalizeComparable(keyword);
  if (!kw) return true;
  return [
    item.groupTitle,
    item.areaTitle,
    item.title,
    item.type,
    item.desc,
    item.meta,
    item.statusLabel,
    item.pointId,
    item.longitude,
    item.latitude,
    item.district,
    item.serviceCenter,
    item.wifiOperator,
  ]
    .map((value) => normalizeComparable(value))
    .join(' ')
    .includes(kw);
}

function groupWifiWorkordersForDisplay(workorders, keyword, expandedMap = {}) {
  const operationMap = {};
  (Array.isArray(workorders) ? workorders : [])
    .filter((item) => workorderMatchesKeyword(item, keyword))
    .forEach((item) => {
      const operationTitle = item.groupTitle || item.operationTitle || '驱虎打狼作战';
      const operationId = `operation-${operationTitle}`;
      const areaKey = item.areaCode || item.areaTitle || item.taskId || 'task';
      const areaId = `${item.sourceType || 'workorder'}-${operationTitle}-${areaKey}`;

      if (!operationMap[operationId]) {
        operationMap[operationId] = {
          id: operationId,
          operationTitle,
          count: 0,
          operationExpanded: expandedMap[operationId] !== false,
          areas: [],
          areaMap: {},
        };
      }

      if (!operationMap[operationId].areaMap[areaId]) {
        const area = {
          id: areaId,
          operationTitle: item.groupTitle || item.operationTitle || '驱虎打狼作战',
          areaTitle: item.areaTitle || `作战区${operationMap[operationId].areas.length + 1}: ${item.areaCode || '未编号'}`,
          statusClass: item.statusClass || 'todo',
          statusLabel: item.statusLabel || '待处理',
          count: 0,
          expanded: expandedMap[areaId] !== false,
          items: [],
        };
        operationMap[operationId].areaMap[areaId] = area;
        operationMap[operationId].areas.push(area);
      }

      const area = operationMap[operationId].areaMap[areaId];
      area.items.push(item);
      area.count += 1;
      area.countLabel = getAreaCountLabel(area.count, area.statusClass);
      operationMap[operationId].count += 1;
    });

  return Object.keys(operationMap).map((key) => {
    const { areaMap, ...operation } = operationMap[key];
    return operation;
  });
}

module.exports = {
  applyCkxsStatusToWifiWorkorders,
  applyOpportunityPoolStatusToWifiWorkorders,
  excludePooledWifiWorkorders,
  flattenWifiTaskWorkorders,
  getPooledWifiDataIds,
  getCkxsWorkorderState,
  isActivePoolRecord,
  isCompletedPoolRecord,
  isRejectedPoolRecord,
  getWifiTaskTabKey,
  groupWifiWorkordersForDisplay,
  groupWorkordersByTab,
  parsePointCoords,
  taskMatchesCurrentUser,
};
