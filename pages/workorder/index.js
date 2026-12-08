const auth = require('../../utils/session/auth');
const { ensureMobileMapLogin, getMobileMapPagePath } = require('../../utils/map/mobileMap');
const { buildTrustedFileUrl, request } = require('../../utils/network/request');
const themeBehavior = require('../../utils/ui/themeBehavior');
const { fetchTaskVisitProgress } = require('../../utils/workOrder/visitHistory');
const {
  formatCheckinLabel,
  withCheckinRecords,
} = require('./checkinRecords');
const {
  createCoordinateCacheKey,
  getCachedPlaceNames,
  reverseGeocodePlaceName,
  setCachedPlaceNames,
} = require('../../utils/map/mapServices');
const {
  flattenWifiTaskWorkorders,
  applyOpportunityPoolStatusToWifiWorkorders,
  excludePooledWifiWorkorders,
  groupWifiWorkordersForDisplay,
  groupWorkordersByTab,
  parsePointCoords,
  taskMatchesCurrentUser,
} = require('./wifiTasks');
const {
  filterRecordsCreatedByUser,
} = require('../../utils/workOrder/workOrderOwnership');
const {
  buildCkxsDetailViewModel,
  buildQjglDetailViewModel,
} = require('../../utils/workOrder/opportunityDetail');
const {
  checkPhoneDuplicate,
  getDuplicatePhoneMessage,
  isCompleteMobile,
} = require('../../utils/workOrder/phoneDuplicateCheck');
const {
  checkWifiPointDuplicate,
  getWifiPointDuplicateMessage,
} = require('../../utils/workOrder/wifiWorkOrderDuplicateCheck');

const WIFI_TASK_PAGE_SIZE = 100;
const CKXS_PAGE_SIZE = 20;
const WORKORDER_TASK_CONCURRENCY = 3;
const WORKORDER_POINT_CONCURRENCY = 3;
const WORKORDER_PLACE_CONCURRENCY = 4;
const BOUND_WORKORDER_TASK_STORAGE_KEY = 'workorder.boundWifiData';
const WORKORDER_CHECKIN_RADIUS_METERS = 500;
const WORKORDER_PLACE_CACHE_STORAGE = 'workorder.placeNameCache.v2';
const CHECKIN_IDLE_TEXT = '请在点位 500 米范围内完成打卡';

function downloadProtectedFile(fileUrl) {
  const token = auth.getToken();
  if (!token || !fileUrl) return Promise.reject(new Error('附件不可用'));

  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: buildTrustedFileUrl(fileUrl),
      header: { Authorization: `Bearer ${token}` },
      success: (res) => {
        if (res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath);
          return;
        }
        reject(new Error(`附件下载失败 (${res.statusCode})`));
      },
      fail: reject,
    });
  });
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

const WIFI_DETAIL_FIELDS = [
  // Legacy data token: task_status is shown in the detail header, not the field grid.
  { key: 'date', label: '采样日期' },
  { key: 'city', label: '城市' },
  { key: 'district', label: '区域' },
  { key: 'service_center', label: '服务中心' },
  { key: 'market_grid', label: '营销网格' },
  { key: 'finished_at', label: '完成时间' },
  { key: 'wifi_mac', label: 'WiFi MAC' },
  { key: 'wifi_operator', label: 'WiFi运营商' },
  { key: 'longitude', label: '经度' },
  { key: 'latitude', label: '纬度' },
  { key: 'building_id', label: '楼栋ID' },
  { key: 'property_id', label: '物业ID' },
  { key: 'village_id', label: '小区ID' },
  { key: 'grid_id', label: '网格ID' },
  { key: 'micro_grid_id', label: '微网格ID' },
  { key: 'connected_devices', label: '连接设备数' },
  { key: 'strongest_signal', label: '最强信号' },
  { key: 'total_samples', label: '总采样数' },
  { key: 'poor_samples', label: '差采样数' },
  { key: 'poor_sample_ratio', label: '差采样占比' },
  { key: 'my_broadband_other_number', label: '我方宽带他方号码数' },
  { key: 'other_broadband_my_number', label: '他方宽带我方号码数' },
  { key: 'my_broadband_my_number', label: '我方宽带我方号码数' },
  { key: 'other_broadband_other_number', label: '他方宽带他方号码数' },
  { key: 'samples_8_13', label: '8-13点采样数' },
  { key: 'samples_13_18', label: '13-18点采样数' },
  { key: 'samples_18_23', label: '18-23点采样数' },
  { key: 'samples_other', label: '其他时段采样数' },
  { key: 'sample_ratio_8_13', label: '8-13点采样占比' },
  { key: 'sample_ratio_13_18', label: '13-18点采样占比' },
  { key: 'sample_ratio_18_23', label: '18-23点采样占比' },
  { key: 'sample_ratio_other', label: '其他时段采样占比' },
  { key: 'concentration_period', label: '集中时段' },
  { key: 'concentration_days_8_13', label: '8-13点集中天数' },
  { key: 'concentration_days_13_18', label: '13-18点集中天数' },
  { key: 'concentration_days_18_23', label: '18-23点集中天数' },
  { key: 'concentration_days_other', label: '其他时段集中天数' },
];

const WORKORDER_TAB_CONFIG = [
  {
    key: 'todo',
    title: '待办工单',
    iconName: 'task-time',
    iconColor: '#2563eb',
    iconBg: 'rgba(37, 99, 235, 0.12)',
  },
  {
    key: 'done',
    title: '已办工单',
    iconName: 'task-checked',
    iconColor: '#16a34a',
    iconBg: 'rgba(22, 163, 74, 0.12)',
  },
  {
    key: 'returned',
    title: '退回工单',
    iconName: 'task-error',
    iconColor: '#f97316',
    iconBg: 'rgba(249, 115, 22, 0.13)',
  },
];

function createEmptyWorkorderGroups() {
  return { todo: [], done: [], returned: [] };
}

function getWorkordersByTab(groups, tabKey) {
  return groups?.[tabKey] || [];
}

function getWorkorderTab(tabKey) {
  return WORKORDER_TAB_CONFIG.find((item) => item.key === tabKey) || WORKORDER_TAB_CONFIG[0];
}

function buildWorkorderTabs(groups) {
  return WORKORDER_TAB_CONFIG.map((item) => ({
    ...item,
    count: getWorkordersByTab(groups, item.key).length,
  }));
}

function buildVisibleWorkorderState(items, expandedMap) {
  const sourceItems = Array.isArray(items) ? items : [];
  return {
    visibleWorkorderGroups: groupWifiWorkordersForDisplay(sourceItems, '', expandedMap),
  };
}

function toFiniteNumber(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function getValidLocation(location) {
  const latitude = toFiniteNumber(location?.latitude);
  const longitude = toFiniteNumber(location?.longitude);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function getDistanceMeters(from, to) {
  const origin = getValidLocation(from);
  const destination = getValidLocation(to);
  if (!origin || !destination) return null;
  const { latitude: fromLatitude, longitude: fromLongitude } = origin;
  const { latitude: toLatitude, longitude: toLongitude } = destination;

  const earthRadius = 6371000;
  const toRadians = (degree) => (degree * Math.PI) / 180;
  const lat1 = toRadians(fromLatitude);
  const lat2 = toRadians(toLatitude);
  const deltaLat = toRadians(toLatitude - fromLatitude);
  const deltaLng = toRadians(toLongitude - fromLongitude);
  const halfChord =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) * Math.sin(deltaLng / 2);
  return earthRadius * 2 * Math.atan2(Math.sqrt(halfChord), Math.sqrt(1 - halfChord));
}

function formatDistanceLabel(distanceMeters) {
  if (!Number.isFinite(distanceMeters)) return '';
  if (distanceMeters < 1000) return `${Math.max(0, Math.round(distanceMeters))}米`;
  const distanceKm = distanceMeters / 1000;
  const precision = distanceKm < 10 ? 1 : 0;
  return `${distanceKm.toFixed(precision).replace(/\.0$/, '')}公里`;
}

function formatCheckinDistanceText(distanceLabel) {
  return distanceLabel ? `当前距离约 ${distanceLabel}` : '当前距离点位待定位';
}

function formatCheckinTime(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function withWorkorderDistances(workorders, userLocation) {
  return (Array.isArray(workorders) ? workorders : []).map((item) => {
    const distanceMeters = getDistanceMeters(userLocation, item);
    const distanceLabel = formatDistanceLabel(distanceMeters);
    return {
      ...item,
      canNavigate: Boolean(getValidLocation(item)),
      distanceMeters,
      distanceLabel,
    };
  });
}

function mapWorkorderGroups(groups, mapper) {
  return {
    todo: (groups?.todo || []).map(mapper),
    done: (groups?.done || []).map(mapper),
    returned: (groups?.returned || []).map(mapper),
  };
}

function getRowsFromResponse(data) {
  if (!data) return [];
  if (Array.isArray(data.rows)) return data.rows;
  if (Array.isArray(data.data?.rows)) return data.data.rows;
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data)) return data;
  return [];
}

function getTotalFromResponse(data, fallbackLength) {
  const total = Number(data?.total ?? data?.data?.total);
  return Number.isFinite(total) ? total : fallbackLength;
}

function getDataObject(data) {
  if (!data) return null;
  if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) return data.data;
  if (typeof data === 'object' && !Array.isArray(data)) return data;
  return null;
}

function getReturnedDetailModule(recordType) {
  return {
    buildDetailViewModel:
      recordType === 'qjgl' ? buildQjglDetailViewModel : buildCkxsDetailViewModel,
  };
}

function getCurrentUserAccount(userInfo = {}) {
  return String(
    userInfo.username ||
      userInfo.user_name ||
      userInfo.userName ||
      userInfo.account ||
      userInfo.login_name ||
      '',
  ).trim();
}

function getCurrentUserPhone(userInfo = {}) {
  return String(
    userInfo.phonenumber ||
      userInfo.phone ||
      userInfo.phoneNumber ||
      userInfo.mobile ||
      userInfo.mobile_phone ||
      '',
  ).trim();
}

function toCamelCase(key) {
  return String(key || '').replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
}

function getDetailValue(record, key) {
  if (!record) return '-';
  const camelKey = toCamelCase(key);
  const value = record[key] ?? record[camelKey];
  if (value === undefined || value === null || value === '') return '-';
  return String(value);
}

function normalizeWifiDetailRecord(record = {}) {
  const dataId = record.dataId ?? record.pointId ?? record.id;

  return {
    ...record,
    id: dataId,
    service_center: record.service_center || record.serviceCenter,
    wifi_operator: record.wifi_operator || record.wifiOperator,
    wifi_mac: record.wifi_mac || record.wifiMac,
    grid_id: record.grid_id || record.gridId,
    micro_grid_id: record.micro_grid_id || record.microGridId,
    connected_devices: record.connected_devices ?? record.connectedDevices,
    strongest_signal: record.strongest_signal ?? record.strongestSignal,
    total_samples: record.total_samples ?? record.totalSamples,
    poor_samples: record.poor_samples ?? record.poorSamples,
    poor_sample_ratio: record.poor_sample_ratio ?? record.poorSampleRatio,
  };
}

function buildWifiDetailFields(record) {
  const normalizedRecord = normalizeWifiDetailRecord(record);
  return WIFI_DETAIL_FIELDS.map((field) => ({
    ...field,
    value: getDetailValue(normalizedRecord, field.key),
  }));
}

function buildBoundWorkorderParams(record = {}) {
  const normalizedRecord = normalizeWifiDetailRecord(record);
  return {
    fromWorkorder: '1',
    wifiDataId: normalizedRecord.id,
    villageId: normalizedRecord.village_id || normalizedRecord.villageId,
    longitude: normalizedRecord.longitude,
    latitude: normalizedRecord.latitude,
    wifiOperator: normalizedRecord.wifi_operator || normalizedRecord.wifiOperator,
    taskId: normalizedRecord.taskId,
  };
}

function buildWorkorderSiteAddress(record = {}) {
  const normalizedRecord = normalizeWifiDetailRecord(record);
  const explicitAddress = String(
    normalizedRecord.site_address ||
      normalizedRecord.siteAddress ||
      normalizedRecord.address ||
      '',
  ).trim();
  if (explicitAddress && explicitAddress !== '-') return explicitAddress;

  const placeName = String(
    normalizedRecord.place_name ||
      normalizedRecord.placeName ||
      normalizedRecord.poi_name ||
      normalizedRecord.poiName ||
      normalizedRecord.title ||
      '',
  ).trim();
  const usablePlaceName =
    placeName && placeName !== '-' && placeName !== '地点识别中' ? placeName : '';
  const prefixes = [
    normalizedRecord.city,
    normalizedRecord.district,
    normalizedRecord.service_center || normalizedRecord.serviceCenter,
  ]
    .map((value) => String(value || '').trim())
    .filter((value, index, values) =>
      value &&
      value !== '-' &&
      !usablePlaceName.includes(value) &&
      values.indexOf(value) === index,
    );
  const fallbackPlace = String(
    normalizedRecord.village_id || normalizedRecord.villageId || '',
  ).trim();

  return prefixes
    .concat(usablePlaceName || fallbackPlace)
    .filter(Boolean)
    .join(' ');
}

function buildBoundWorkorderQuery(record = {}) {
  const params = buildBoundWorkorderParams(record);
  const query = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map((key) => `${key}=${encodeURIComponent(String(params[key]))}`)
    .join('&');
  return query ? `?${query}` : '';
}

function cacheBoundWorkorderTask(target, record = {}) {
  const params = buildBoundWorkorderParams(record);
  if (!params.wifiDataId) return;
  try {
    wx.setStorageSync(BOUND_WORKORDER_TASK_STORAGE_KEY, {
      ...params,
      target,
      createdAt: Date.now(),
    });
  } catch (e) {
    // URL query remains the primary transport; storage only makes the handoff more reliable.
  }
}

function shouldLogWorkorderDebug() {
  try {
    return wx.getAccountInfoSync().envVersion !== 'release';
  } catch (e) {
    return true;
  }
}

function logWorkorderDebug(stage, payload) {
  if (!shouldLogWorkorderDebug()) return;
  console.log(`[WorkorderDebug] ${stage}`, payload);
}

Page({
  behaviors: [themeBehavior],

  data: {
    activeWorkorderTab: 'todo',
    activeWorkorderTitle: getWorkorderTab('todo').title,
    activeWorkorderIconName: getWorkorderTab('todo').iconName,
    activeWorkorderIconColor: getWorkorderTab('todo').iconColor,
    activeWorkorderIconBg: getWorkorderTab('todo').iconBg,
    workorderGroups: createEmptyWorkorderGroups(),
    workorderTabs: buildWorkorderTabs(createEmptyWorkorderGroups()),
    visibleWorkorderGroups: [],
    expandedWorkorderGroups: {},
    loading: false,
    loginRequired: false,
    userLocation: null,
    locatingWorkorderDistance: false,
    returnedDetailVisible: false,
    returnedDetailLoading: false,
    returnedDetailItem: null,
    returnedDetailMode: '',
    returnedDetailRecord: null,
    returnedDetailSections: [],
    returnedDetailStatusClass: '',
    returnedDetailMediaLoading: false,
    checkinVisible: false,
    checkinPendingRecord: null,
    checkinDistanceLabel: '',
    checkinDistanceText: formatCheckinDistanceText(''),
    checkinStatusText: CHECKIN_IDLE_TEXT,
    checkinStatusClass: 'idle',
    checkinTime: '',
    checkinLoading: false,
    detailVisible: false,
    detailRecord: null,
    detailFields: [],
    onsiteCompletionVisible: false,
    onsiteCustomerAtHome: true,
    onsiteCustomerName: '',
    onsitePhoneNumber: '',
    onsiteNotAtHomeReasons: [],
    onsiteNotAtHomeReasonItems: [
      { id: 'reason_1', label: '客户长期出差', checked: false },
      { id: 'reason_2', label: '客户走人户', checked: false },
      { id: 'reason_3', label: '客户出门买东西', checked: false },
      { id: 'reason_4', label: '客户已搬家', checked: false },
      { id: 'reason_5', label: '其他', checked: false },
    ],
    onsiteNotAtHomeOtherReason: '',
    onsiteCompletionSubmitting: false,
    onsitePhoneChecking: false,
    onsitePhoneDuplicate: false,
    openingTaskMap: false,
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({
        value: 'workorder',
        hidden: false,
      });
    }

    this.refreshWorkorderCheckinLabels();
    this.stopWorkorderCheckinLabelTimer();
    this._checkinLabelTimer = setInterval(() => this.refreshWorkorderCheckinLabels(), 60000);
    this.fetchWifiTaskWorkorders();
  },

  async openTaskMap() {
    if (this.data.openingTaskMap) return;
    this.setData({ openingTaskMap: true });
    try {
      if (!(await ensureMobileMapLogin())) return;
      wx.switchTab({
        url: getMobileMapPagePath(),
        fail: () => wx.showToast({ title: '地图页面打开失败', icon: 'none' }),
      });
    } finally {
      this.setData({ openingTaskMap: false });
    }
  },

  onHide() {
    this.stopWorkorderCheckinLabelTimer();
  },

  onUnload() {
    this.stopWorkorderCheckinLabelTimer();
    this._workorderLoadVersion = (this._workorderLoadVersion || 0) + 1;
  },

  stopWorkorderCheckinLabelTimer() {
    if (this._checkinLabelTimer) clearInterval(this._checkinLabelTimer);
    this._checkinLabelTimer = null;
  },

  refreshWorkorderCheckinLabels(now = new Date()) {
    let changed = false;
    const todo = (this.data.workorderGroups?.todo || []).map((item) => {
      const checkinLabel = formatCheckinLabel(item.checkedInAt, now);
      if ((item.checkinLabel || '') === checkinLabel) return item;
      changed = true;
      return { ...item, checkinLabel };
    });
    if (!changed) return;

    this.setData({
      workorderGroups: { ...this.data.workorderGroups, todo },
      ...(this.data.activeWorkorderTab === 'todo'
        ? buildVisibleWorkorderState(todo, this.data.expandedWorkorderGroups) : {}),
    });
  },

  async onPullDownRefresh() {
    if (this.data.loading) {
      wx.showToast({ title: '刷新中', icon: 'loading', duration: 800 });
      wx.stopPullDownRefresh();
      return;
    }

    wx.showLoading({ title: '刷新中' });
    try {
      await this.fetchWifiTaskWorkorders();
    } finally {
      wx.hideLoading();
      wx.stopPullDownRefresh();
    }
  },

  onWorkorderTabTap(e) {
    const tabKey = String(e?.currentTarget?.dataset?.key || '');
    if (!tabKey || tabKey === this.data.activeWorkorderTab) return;

    const tab = getWorkorderTab(tabKey);
    const workorders = getWorkordersByTab(this.data.workorderGroups, tabKey);
    const visibleState = buildVisibleWorkorderState(workorders, this.data.expandedWorkorderGroups);

    this.setData({
      activeWorkorderTab: tabKey,
      activeWorkorderTitle: tab.title,
      activeWorkorderIconName: tab.iconName,
      activeWorkorderIconColor: tab.iconColor,
      activeWorkorderIconBg: tab.iconBg,
      ...visibleState,
    });
  },

  toggleWorkorderGroup(e) {
    const groupId = String(e?.currentTarget?.dataset?.id || '');
    if (!groupId) return;

    const expandedWorkorderGroups = {
      ...this.data.expandedWorkorderGroups,
      [groupId]: this.data.expandedWorkorderGroups[groupId] === false,
    };
    const workorders = getWorkordersByTab(
      this.data.workorderGroups,
      this.data.activeWorkorderTab,
    );

    this.setData({
      expandedWorkorderGroups,
      visibleWorkorderGroups: groupWifiWorkordersForDisplay(
        workorders,
        '',
        expandedWorkorderGroups,
      ),
    });
  },

  toggleWorkorderOperation(e) {
    const operationId = String(e?.currentTarget?.dataset?.id || '');
    if (!operationId) return;

    const currentOperation = (this.data.visibleWorkorderGroups || []).find(
      (group) => group.id === operationId,
    );
    const nextExpanded = !(currentOperation?.operationExpanded !== false);
    const expandedWorkorderGroups = {
      ...this.data.expandedWorkorderGroups,
      [operationId]: nextExpanded,
    };

    this.setData({
      expandedWorkorderGroups,
      visibleWorkorderGroups: (this.data.visibleWorkorderGroups || []).map((group) => (
        group.id === operationId ? { ...group, operationExpanded: nextExpanded } : group
      )),
    });
  },

  async fetchWifiTaskWorkorders() {
    if (this.data.loading) return;

    const loadVersion = (this._workorderLoadVersion || 0) + 1;
    this._workorderLoadVersion = loadVersion;

    if (!auth.isLoggedIn()) {
      const emptyGroups = createEmptyWorkorderGroups();
      this.setData({
        loginRequired: true,
        workorderGroups: emptyGroups,
        workorderTabs: buildWorkorderTabs(emptyGroups),
        visibleWorkorderGroups: [],
      });
      return;
    }

    this.setData({ loading: true, loginRequired: false });

    try {
      const tasks = await this.fetchAllWifiTasks();
      const ckxsRecords = await this.fetchAllCkxsRecords().catch((err) => {
        logWorkorderDebug('ckxsStatusLoadError', {
          statusCode: err?.statusCode || '',
          msg: err?.data?.msg || err?.data?.detail || err?.errMsg || '',
        });
        return [];
      });
      const qjglRecords = await this.fetchAllQjglRecords().catch((err) => {
        logWorkorderDebug('qjglStatusLoadError', {
          statusCode: err?.statusCode || '',
          msg: err?.data?.msg || err?.data?.detail || err?.errMsg || '',
        });
        return [];
      });
      const currentUser = auth.getUserInfo() || {};
      // fetchAllWifiTasks already verifies ownership before enriching each row.
      // Detail responses may omit assignee fields, so do not reject the same task a second time.
      const baseWifiWorkorders = flattenWifiTaskWorkorders(
        tasks,
        currentUser,
        { skipUserFilter: true },
      );
      const workordersWithOpportunityStatus = applyOpportunityPoolStatusToWifiWorkorders(
        baseWifiWorkorders,
        ckxsRecords,
        qjglRecords,
      );
      // 蓄水、弃降正常记录进入商机池；后端拒绝/驳回的记录保留并进入退回工单。
      const workordersOutsideOpportunityPool = excludePooledWifiWorkorders(
        workordersWithOpportunityStatus,
        ckxsRecords,
        qjglRecords,
      );
      const userLocation = this.data.userLocation;
      const placeNameCache = getCachedPlaceNames(WORKORDER_PLACE_CACHE_STORAGE);
      let placeNameCacheChanged = false;
      const wifiWorkorders = withWorkorderDistances(workordersOutsideOpportunityPool, userLocation)
        .map((item) => {
          const cacheKey = createCoordinateCacheKey(item);
          if (!cacheKey) return item;
          const existingPlaceName = String(item.placeName || '').trim();
          if (existingPlaceName) {
            if (placeNameCache[cacheKey] !== existingPlaceName) {
              placeNameCache[cacheKey] = existingPlaceName;
              placeNameCacheChanged = true;
            }
            return item;
          }
          const cachedPlaceName = String(placeNameCache[cacheKey] || '').trim();
          return cachedPlaceName
            ? { ...item, title: cachedPlaceName, placeName: cachedPlaceName }
            : item;
        });
      if (placeNameCacheChanged) {
        setCachedPlaceNames(placeNameCache, WORKORDER_PLACE_CACHE_STORAGE);
      }
      logWorkorderDebug('flatten', {
        enrichedTasks: tasks.length,
        pointWorkorders: wifiWorkorders.length,
        ckxsRecords: ckxsRecords.length,
        qjglRecords: qjglRecords.length,
      });
      const workorderGroups = groupWorkordersByTab(wifiWorkorders);
      const workorderTabs = buildWorkorderTabs(workorderGroups);
      const activeWorkorders = getWorkordersByTab(workorderGroups, this.data.activeWorkorderTab);
      const visibleState = buildVisibleWorkorderState(
        activeWorkorders,
        this.data.expandedWorkorderGroups,
      );

      this.setData({
        workorderGroups,
        workorderTabs,
        userLocation,
        ...visibleState,
        loading: false,
      });
      // 距离只按经纬度计算；定位和地名解析分别更新当前列表，互不等待。
      const distanceRefresh = this.refreshWorkorderDistances(loadVersion);
      const checkinRefresh = this.refreshWorkorderCheckins(loadVersion);
      this.resolveAndApplyWorkorderPlaceNames(workorderGroups, loadVersion).catch((err) => {
        const message = err?.message || err?.errMsg || '';
        logWorkorderDebug('placeNamesLoadError', { msg: message });
        if (message.includes('所有高德地图 Key 今日配额已用完')) {
          wx.showToast({ title: '地图服务今日额度已用完，请稍后再试或联系管理员', icon: 'none', duration: 3500 });
        }
      });
      await Promise.all([distanceRefresh, checkinRefresh]);
    } catch (err) {
      this.handleWorkorderLoadError(err);
    }
  },

  async refreshWorkorderCheckins(loadVersion = this._workorderLoadVersion) {
    const taskIds = Array.from(new Set((this.data.workorderGroups?.todo || [])
      .filter((item) => item.sourceType === 'wifi-task' && item.taskId)
      .map((item) => String(item.taskId))));
    // 一个任务只查一次，覆盖其全部待办点位；查询不阻塞卡片、距离或地名展示。
    await mapWithConcurrency(taskIds, WORKORDER_TASK_CONCURRENCY, async (taskId) => {
      if (loadVersion !== this._workorderLoadVersion) return;
      const revision = (this._workorderCheckinRevision || 0) + 1;
      this._workorderCheckinRevision = revision;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (loadVersion !== this._workorderLoadVersion) return;
        try {
          const progress = await fetchTaskVisitProgress(taskId);
          if (loadVersion !== this._workorderLoadVersion) return;
          const timesByPoint = {};
          withCheckinRecords((this.data.workorderGroups?.todo || [])
            .filter((item) => String(item.taskId) === taskId), { [taskId]: progress }).forEach((item) => {
            timesByPoint[String(item.pointId)] = item.checkedInAt;
          });
          this.applyWorkorderCheckinTimes(taskId, timesByPoint, revision);
          return;
        } catch (err) {
          if (attempt === 1) {
            logWorkorderDebug('checkinTimeLoadError', { taskId, msg: err?.message || err?.errMsg || '' });
          }
        }
      }
    });
  },

  applyWorkorderCheckinTimes(taskId, timesByPoint, revision) {
    const pointRevisions = this._workorderCheckinPointRevisions || {};
    this._workorderCheckinPointRevisions = pointRevisions;
    let changed = false;
    const todo = (this.data.workorderGroups?.todo || []).map((item) => {
      if (item.sourceType !== 'wifi-task' || String(item.taskId) !== String(taskId)
        || !Object.prototype.hasOwnProperty.call(timesByPoint, String(item.pointId))) return item;
      const key = JSON.stringify([String(taskId), String(item.pointId)]);
      // 详情可能已查到更新的触客记录；较早发出的列表请求不能覆盖该点位。
      if ((pointRevisions[key] || 0) > revision) return item;
      pointRevisions[key] = revision;
      const checkedInAt = timesByPoint[String(item.pointId)] || '';
      const checkinLabel = formatCheckinLabel(checkedInAt);
      if (item.checkedInAt === checkedInAt && item.checkinLabel === checkinLabel) return item;
      changed = true;
      return { ...item, checkedInAt, checkinLabel };
    });
    if (!changed) return;
    this.setData({
      workorderGroups: { ...this.data.workorderGroups, todo },
      ...(this.data.activeWorkorderTab === 'todo'
        ? buildVisibleWorkorderState(todo, this.data.expandedWorkorderGroups) : {}),
    });
  },

  handleVisitHistoryLoaded(e) {
    const { taskId, pointId, latestNotAtHomeTime } = e?.detail || {};
    if (!taskId || !pointId || latestNotAtHomeTime === undefined) return;
    const revision = (this._workorderCheckinRevision || 0) + 1;
    this._workorderCheckinRevision = revision;
    this.applyWorkorderCheckinTimes(taskId, { [String(pointId)]: latestNotAtHomeTime }, revision);
  },

  async fetchAllWifiTasks() {
    const pageSize = WIFI_TASK_PAGE_SIZE;
    const currentUser = auth.getUserInfo() || {};
    const assignedUserAccount = getCurrentUserAccount(currentUser);
    logWorkorderDebug('currentUser', {
      assigned_user_account: assignedUserAccount,
      phone: currentUser.phonenumber || currentUser.phone || currentUser.phoneNumber || '',
      name: currentUser.real_name || currentUser.realName || currentUser.name || '',
    });
    const fetchPage = async (pageNum, acc) => {
      const requestData = {
        page_num: pageNum,
        page_size: pageSize,
      };

      const res = await request({
        url: '/sc_wifi_tasklist/',
        method: 'GET',
        data: requestData,
      });

      const rawRows = getRowsFromResponse(res?.data);
      const rows = rawRows.filter((task) => taskMatchesCurrentUser(task, currentUser));
      logWorkorderDebug('listPage', {
        page_num: pageNum,
        returnedRows: rawRows.length,
        matchedRows: rows.length,
        total: getTotalFromResponse(res?.data, acc.length + rawRows.length),
      });
      const total = getTotalFromResponse(res?.data, acc.length + rows.length);
      const detailRows = await this.fetchWifiTaskDetails(rows);
      const nextAcc = acc.concat(detailRows);
      if (!rawRows.length || nextAcc.length >= total || rawRows.length < pageSize) return nextAcc;
      return fetchPage(pageNum + 1, nextAcc);
    };

    return fetchPage(1, []);
  },

  async fetchAllCkxsRecords() {
    const currentUser = auth.getUserInfo() || {};
    const submitterPhone = getCurrentUserPhone(currentUser);
    if (!submitterPhone) return [];
    const fetchPage = async (pageNum, acc) => {
      const requestData = {
        page_num: pageNum,
        page_size: CKXS_PAGE_SIZE,
      };
      if (submitterPhone) requestData.submitter_phone = submitterPhone;

      const res = await request({
        url: '/sc_ckxs/',
        method: 'GET',
        data: requestData,
      });
      const rows = filterRecordsCreatedByUser(getRowsFromResponse(res?.data), currentUser);
      const nextAcc = acc.concat(rows);
      const total = getTotalFromResponse(res?.data, nextAcc.length);
      if (!rows.length || nextAcc.length >= total || rows.length < CKXS_PAGE_SIZE) return nextAcc;
      return fetchPage(pageNum + 1, nextAcc);
    };

    return fetchPage(1, []);
  },

  async fetchAllQjglRecords() {
    const currentUser = auth.getUserInfo() || {};
    const submitterPhone = getCurrentUserPhone(currentUser);
    if (!submitterPhone) return [];
    const fetchPage = async (pageNum, acc) => {
      const requestData = {
        page_num: pageNum,
        page_size: CKXS_PAGE_SIZE,
      };
      if (submitterPhone) requestData.submitter_phone = submitterPhone;

      const res = await request({
        url: '/sc_qjgl/',
        method: 'GET',
        data: requestData,
      });
      const rows = filterRecordsCreatedByUser(getRowsFromResponse(res?.data), currentUser);
      const nextAcc = acc.concat(rows);
      const total = getTotalFromResponse(res?.data, nextAcc.length);
      if (!rows.length || nextAcc.length >= total || rows.length < CKXS_PAGE_SIZE) return nextAcc;
      return fetchPage(pageNum + 1, nextAcc);
    };

    return fetchPage(1, []);
  },

  getCurrentLocation() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        type: 'gcj02',
        success: (res) => {
          const location = getValidLocation(res);
          if (location) resolve(location);
          else reject(new Error('定位未返回有效坐标'));
        },
        fail: reject,
      });
    });
  },

  applyWorkorderLocation(userLocation) {
    const location = getValidLocation(userLocation);
    if (!location) return;
    const workorderGroups = mapWorkorderGroups(this.data.workorderGroups, (item) => (
      withWorkorderDistances([item], location)[0]
    ));
    this.setData({
      userLocation: location,
      workorderGroups,
      ...buildVisibleWorkorderState(
        getWorkordersByTab(workorderGroups, this.data.activeWorkorderTab),
        this.data.expandedWorkorderGroups,
      ),
    });
  },

  async refreshWorkorderDistances(loadVersion = this._workorderLoadVersion) {
    const requestId = (this._workorderDistanceRequestId || 0) + 1;
    this._workorderDistanceRequestId = requestId;
    this.setData({ locatingWorkorderDistance: true });
    try {
      const userLocation = await this.getCurrentLocation();
      if (loadVersion !== this._workorderLoadVersion || requestId !== this._workorderDistanceRequestId) return;
      this.applyWorkorderLocation(userLocation);
    } catch (err) {
      logWorkorderDebug('distanceLocationError', { msg: err?.message || err?.errMsg || '' });
    } finally {
      if (loadVersion === this._workorderLoadVersion && requestId === this._workorderDistanceRequestId) {
        this.setData({ locatingWorkorderDistance: false });
      }
    }
  },

  applyResolvedWorkorderPlaceName(cacheKey, placeName, loadVersion) {
    if (!cacheKey || !placeName || loadVersion !== this._workorderLoadVersion) return;
    let changed = false;
    const namedGroups = mapWorkorderGroups(this.data.workorderGroups, (item) => {
      if (createCoordinateCacheKey(item) !== cacheKey || item.placeName === placeName) return item;
      changed = true;
      return { ...item, title: placeName, placeName };
    });
    if (!changed) return;
    const activeWorkorders = getWorkordersByTab(namedGroups, this.data.activeWorkorderTab);
    this.setData({
      workorderGroups: namedGroups,
      ...buildVisibleWorkorderState(activeWorkorders, this.data.expandedWorkorderGroups),
    });
  },

  async resolveAndApplyWorkorderPlaceNames(workorderGroups, loadVersion) {
    const cache = getCachedPlaceNames(WORKORDER_PLACE_CACHE_STORAGE);
    const sourceItems = []
      .concat(workorderGroups?.todo || [])
      .concat(workorderGroups?.done || [])
      .concat(workorderGroups?.returned || []);
    const seen = {};
    const uniqueItems = sourceItems.filter((item) => {
      const cacheKey = createCoordinateCacheKey(item);
      if (!cacheKey || cache[cacheKey] || seen[cacheKey]) return false;
      seen[cacheKey] = true;
      return true;
    });

    if (!uniqueItems.length) return;

    const placeResults = await mapWithConcurrency(
      uniqueItems,
      WORKORDER_PLACE_CONCURRENCY,
      (item) => reverseGeocodePlaceName(item, {
        cache,
        cacheStorageKey: WORKORDER_PLACE_CACHE_STORAGE,
        radius: 200,
        pageSize: 1,
      }).then((result) => {
        if (result.cacheKey && result.placeName) {
          this.applyResolvedWorkorderPlaceName(result.cacheKey, result.placeName, loadVersion);
        }
        return result;
      }).catch((err) => {
        if (String(err?.message || '').includes('所有高德地图 Key 今日配额已用完')) throw err;
        logWorkorderDebug('placeNameLoadError', {
          pointId: item.pointId || '',
          msg: err?.data?.message || err?.errMsg || err?.message || '',
        });
        return { cacheKey: createCoordinateCacheKey(item), placeName: '' };
      }),
    );
    placeResults.forEach((item) => {
      if (item.cacheKey && item.placeName) {
        cache[item.cacheKey] = item.placeName;
      }
    });

    if (loadVersion !== this._workorderLoadVersion) return;

    // 地名查询期间可能完成定位或打卡，以当前列表为准，保留最新距离和打卡状态。
    const namedGroups = mapWorkorderGroups(this.data.workorderGroups, (item) => {
      const placeName = cache[createCoordinateCacheKey(item)];
      return placeName ? { ...item, title: placeName, placeName } : item;
    });
    const activeWorkorders = getWorkordersByTab(namedGroups, this.data.activeWorkorderTab);
    const visibleState = buildVisibleWorkorderState(
      activeWorkorders,
      this.data.expandedWorkorderGroups,
    );

    setCachedPlaceNames(cache, WORKORDER_PLACE_CACHE_STORAGE);
    this.setData({
      workorderGroups: namedGroups,
      ...visibleState,
    });
  },

  async fetchWifiTaskDetails(tasks) {
    return mapWithConcurrency(
      tasks,
      WORKORDER_TASK_CONCURRENCY,
      async (taskItem) => {
        const task = taskItem || {};
        const taskId = task.id ?? task.row_id ?? task.rowId ?? task.task_id ?? task.taskId;
        if (!taskId) {
          return task;
        }
        const detail = await this.fetchWifiTaskDetail(taskId).catch(() => null);
        const baseTask = {
          ...task,
          ...(detail || {}),
        };
        let pointIds = this.getTaskPointIds(baseTask);
        const wifiData = await this.fetchWifiData(taskId).catch(() => []);
        if (!pointIds.length) {
          pointIds = this.getWifiDataPointIds(wifiData);
        }
        const pointDetails = await this.fetchWifiPointDetailsForTask(pointIds).catch(() => []);
        const fallbackPoints = parsePointCoords(
          baseTask.point_coords || baseTask.pointCoords || baseTask.points,
        );
        return {
          ...baseTask,
          point_details: this.mergeWifiDataIntoPointDetails(
            pointDetails,
            wifiData,
            fallbackPoints,
          ),
        };
      },
    );
  },

  mergeWifiDataIntoPointDetails(pointDetails, wifiData, fallbackPoints = []) {
    const details = Array.isArray(pointDetails) ? pointDetails : [];
    const rows = Array.isArray(wifiData) ? wifiData : [];
    const fallbackRows = Array.isArray(fallbackPoints) ? fallbackPoints : [];
    const orderedIds = [];
    const rowsById = {};

    [fallbackRows, rows, details].forEach((sourceRows) => {
      sourceRows.forEach((row) => {
        const id = row?.id ?? row?.point_id ?? row?.pointId;
        const key = String(id || '').trim();
        if (!key) return;
        if (!rowsById[key]) orderedIds.push(key);
        rowsById[key] = { ...(rowsById[key] || {}), ...row };
      });
    });

    return orderedIds.map((id) => rowsById[id]);
  },

  getTaskPointIds(task) {
    const points = parsePointCoords(task?.point_coords || task?.pointCoords || task?.points);
    const seen = {};
    return points
      .map((item) => item?.id ?? item?.point_id ?? item?.pointId)
      .filter((id) => {
        const text = String(id || '').trim();
        if (!text || seen[text]) return false;
        seen[text] = true;
        return true;
      });
  },

  getWifiDataPointIds(wifiData) {
    const seen = {};
    return (Array.isArray(wifiData) ? wifiData : [])
      .map((item) => item?.id ?? item?.point_id ?? item?.pointId)
      .filter((id) => {
        const text = String(id || '').trim();
        if (!text || seen[text]) return false;
        seen[text] = true;
        return true;
      });
  },

  async fetchWifiPointDetailsForTask(pointIds) {
    const sourceIds = Array.isArray(pointIds) ? pointIds : [];
    const details = await mapWithConcurrency(
      sourceIds,
      WORKORDER_POINT_CONCURRENCY,
      async (pointId) => {
        const pointDetail = await this.fetchWifiPointDetail(pointId).catch((err) => {
          logWorkorderDebug('pointDetailError', {
            pointId,
            statusCode: err?.statusCode || '',
            msg: err?.data?.msg || err?.data?.detail || err?.errMsg || '',
          });
          return null;
        });
        return pointDetail;
      },
    );
    return details.filter(Boolean);
  },

  normalizeWifiPointDetailRecord(item, detail) {
    const mergedDetail = detail || {};
    return normalizeWifiDetailRecord({
      ...item,
      ...mergedDetail,
      dataId: mergedDetail.id || item.dataId || item.pointId,
      id: mergedDetail.id || item.pointId,
      latitude: mergedDetail.latitude ?? item.latitude,
      longitude: mergedDetail.longitude ?? item.longitude,
      district: mergedDetail.district || item.district,
      serviceCenter:
        mergedDetail.service_center || mergedDetail.serviceCenter || item.serviceCenter,
      wifiOperator:
        mergedDetail.wifi_operator || mergedDetail.wifiOperator || item.wifiOperator,
      wifiMac: mergedDetail.wifi_mac || mergedDetail.wifiMac || item.wifiMac,
      gridId: mergedDetail.grid_id || mergedDetail.gridId || item.gridId,
      microGridId:
        mergedDetail.micro_grid_id || mergedDetail.microGridId || item.microGridId,
      connectedDevices:
        mergedDetail.connected_devices ?? mergedDetail.connectedDevices ?? item.connectedDevices,
      strongestSignal:
        mergedDetail.strongest_signal ?? mergedDetail.strongestSignal ?? item.strongestSignal,
      totalSamples: mergedDetail.total_samples ?? mergedDetail.totalSamples ?? item.totalSamples,
      poorSamples: mergedDetail.poor_samples ?? mergedDetail.poorSamples ?? item.poorSamples,
      poorSampleRatio:
        mergedDetail.poor_sample_ratio ?? mergedDetail.poorSampleRatio ?? item.poorSampleRatio,
    });
  },

  async fetchWifiTaskDetail(taskId) {
    const res = await request({
      url: `/sc_wifi_tasklist/${encodeURIComponent(String(taskId))}`,
      method: 'GET',
    });
    return getDataObject(res?.data);
  },

  async fetchWifiData(taskId) {
    const res = await request({
      url: `/sc_wifi_tasklist/${encodeURIComponent(String(taskId))}/wifi-data`,
      method: 'GET',
    });
    const data = res?.data?.data ?? res?.data;
    return Array.isArray(data) ? data : [];
  },

  async fetchWifiPointDetail(pointId) {
    const res = await request({
      url: `/sc_wifi_tasklist/point/${encodeURIComponent(String(pointId))}`,
      method: 'GET',
    });
    return getDataObject(res?.data);
  },

  /**
   * 更新任务触客进度
   * 使用接口: POST /task_progress_detail/{task_id}
   * @param {number|string} taskId   - 任务ID
   * @param {number|string} pointId  - 点位ID
   * @param {string} visitStatus     - 触客状态，如 "不在家"、"已完成"、"已蓄水" 等
   * @returns {Promise<boolean>}     true=写入成功, false=写入失败
   */
  async updateVisitProgress(taskId, pointId, visitStatus) {
    if (!taskId || !pointId || !visitStatus) {
      console.warn('[updateVisitProgress] 参数缺失，跳过写入', { taskId, pointId, visitStatus });
      return false;
    }

    // 1. 先获取当前进度，确定是第几次触客
    let visitCount = '第一次';
    try {
      const getRes = await request({
        url: `/task_progress_detail/${taskId}`,
        method: 'GET',
      });
      const progress = getRes?.data?.data || {};
      const pointProgress = progress[String(pointId)] || {};
      const existingKeys = Object.keys(pointProgress);
      if (existingKeys.length > 0) {
        // 已有 N 次记录，本次为第 N+1 次
        const countMap = { '一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9 };
        let maxNum = 0;
        existingKeys.forEach(key => {
          const match = key.match(/^第([一二三四五六七八九]+)次$/);
          if (match) {
            const num = countMap[match[1]] || 0;
            if (num > maxNum) maxNum = num;
          }
        });
        const nums = ['','一','二','三','四','五','六','七','八','九','十'];
        visitCount = `第${nums[maxNum + 1] || String(maxNum + 1)}次`;
      }
    } catch (err) {
      // GET 失败则默认使用 "第一次"，继续尝试写入
      console.warn('[updateVisitProgress] GET 失败，默认使用第一次', err);
    }

    // 2. 写入触客记录（POST 追加单条记录）
    try {
      const postRes = await request({
        url: `/task_progress_detail/${taskId}`,
        method: 'POST',
        data: {
          point_id: String(pointId),
          visit_count: visitCount,
          visit_status: visitStatus,
        },
      });
      if (postRes.statusCode !== 200 && postRes.statusCode !== 201) {
        console.error('[updateVisitProgress] POST 返回非成功状态码', postRes.statusCode, postRes.data);
        return false;
      }
      console.log('[updateVisitProgress] 写入成功', { taskId, pointId, visitCount, visitStatus });
      return true;
    } catch (err) {
      console.error('[updateVisitProgress] POST 失败', err);
      return false;
    }
  },

  handleWorkorderLoadError(err) {
    const statusCode = Number(err?.statusCode || 0);
    if (statusCode === 401 || statusCode === 403) {
      const emptyGroups = createEmptyWorkorderGroups();
      this.setData({
        loading: false,
        loginRequired: true,
        workorderGroups: emptyGroups,
        workorderTabs: buildWorkorderTabs(emptyGroups),
        visibleWorkorderGroups: [],
      });
      wx.showToast({ title: '登录已失效，请重新登录', icon: 'none' });
      return;
    }

    console.warn('加载WiFi任务工单失败');
    this.setData({ loading: false });
    wx.showToast({ title: '加载工单失败', icon: 'none' });
  },

  handleWorkorderAction(e) {
    const item = e?.currentTarget?.dataset?.item || {};
    if (item.statusClass === 'returned') {
      this.openReturnedWorkorderDetail(item);
      return;
    }
    this.openWorkorder(e);
  },

  async openReturnedWorkorderDetail(item = {}) {
    const poolRecordId = item.poolRecordId || item.ckxsRecordId || item.qjglRecordId;
    const poolRecordType = item.poolRecordType || (item.qjglRecordId ? 'qjgl' : 'ckxs');
    if (!poolRecordId || !['ckxs', 'qjgl'].includes(poolRecordType)) {
      wx.showToast({ title: '缺少退回工单记录', icon: 'none' });
      return;
    }
    if (this.data.returnedDetailLoading) return;

    this.setData({ returnedDetailLoading: true });
    wx.showLoading({ title: '加载详情...' });

    try {
      const [recordRes, pointDetail] = await Promise.all([
        request({
          url: `/sc_${poolRecordType}/${encodeURIComponent(String(poolRecordId))}`,
          method: 'GET',
        }),
        item.pointId ? this.fetchWifiPointDetail(item.pointId).catch(() => null) : null,
      ]);
      if (recordRes.statusCode !== 200) {
        throw new Error(recordRes?.data?.msg || recordRes?.data?.detail || '退回工单详情加载失败');
      }

      const rawRecord = getDataObject(recordRes.data);
      if (!rawRecord) throw new Error('退回工单详情为空');

      const detailModule = getReturnedDetailModule(poolRecordType);
      const detailViewModel = detailModule.buildDetailViewModel({
        rawRecord,
        pointDetail: pointDetail || item,
      });
      const detailRecord = detailViewModel.record || rawRecord;

      this.setData({
        returnedDetailVisible: true,
        returnedDetailItem: item,
        returnedDetailMode: poolRecordType,
        returnedDetailRecord: detailRecord,
        returnedDetailSections: detailViewModel.sections || [],
        returnedDetailStatusClass:
          poolRecordType === 'qjgl'
            ? detailRecord.statusClass
            : Reflect.get(detailRecord, '_statusClass'),
        returnedDetailMediaLoading: Boolean(
          poolRecordType === 'qjgl' && (detailRecord.videoPath || detailRecord.imagePaths?.length),
        ),
      });
      if (poolRecordType === 'ckxs' && detailRecord.app_imgs_path) {
        this.loadReturnedCkxsImage(detailRecord);
      }
      if (poolRecordType === 'qjgl') {
        this.loadReturnedQjglMedia(detailRecord);
      }
    } catch (err) {
      const message = err?.data?.msg || err?.data?.detail || err?.message || '退回工单详情加载失败';
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ returnedDetailLoading: false });
    }
  },

  onReturnedDetailMaskTap(e) {
    if (e && e.target !== e.currentTarget) return;
    this.closeReturnedWorkorderDetail();
  },

  closeReturnedWorkorderDetail() {
    this.setData({
      returnedDetailVisible: false,
      returnedDetailItem: null,
      returnedDetailMode: '',
      returnedDetailRecord: null,
      returnedDetailSections: [],
      returnedDetailStatusClass: '',
      returnedDetailMediaLoading: false,
    });
  },

  async loadReturnedCkxsImage(record) {
    const expectedId = String(record?.id || record?.work_order_no || '');
    try {
      const tempPath = await downloadProtectedFile(record.app_imgs_path);
      const current = this.data.returnedDetailRecord;
      const currentId = String(current?.id || current?.work_order_no || '');
      if (!this.data.returnedDetailVisible || currentId !== expectedId) return;
      this.setData({ 'returnedDetailRecord._appImgLocalPath': tempPath });
    } catch (error) {
      // 保留附件入口，点击时再提示具体下载错误。
    }
  },

  async previewReturnedCkxsImage() {
    const record = this.data.returnedDetailRecord;
    if (!record?.app_imgs_path) return;
    let imageUrl = Reflect.get(record, '_appImgLocalPath');
    if (!imageUrl) {
      wx.showLoading({ title: '加载附件', mask: true });
      try {
        imageUrl = await downloadProtectedFile(record.app_imgs_path);
        this.setData({ 'returnedDetailRecord._appImgLocalPath': imageUrl });
      } catch (error) {
        wx.showToast({ title: error?.message || '图片加载失败', icon: 'none' });
        return;
      } finally {
        wx.hideLoading();
      }
    }
    wx.previewImage({ urls: [imageUrl], current: imageUrl });
  },

  async openReturnedCkxsInquiryFile() {
    const record = this.data.returnedDetailRecord;
    const fileUrl = record?.inquiry_comparison_path;
    if (!fileUrl) return;
    wx.showLoading({ title: '打开附件', mask: true });
    try {
      const tempPath = await downloadProtectedFile(fileUrl);
      if (Reflect.get(record, '_inquiryIsImage')) {
        wx.previewImage({ urls: [tempPath], current: tempPath });
      } else {
        wx.openDocument({
          filePath: tempPath,
          showMenu: true,
          fail: () => wx.showToast({ title: '文件打开失败', icon: 'none' }),
        });
      }
    } catch (error) {
      wx.showToast({ title: error?.message || '附件打开失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  async loadReturnedQjglMedia(record) {
    const expectedId = String(record?.id || record?.work_order_no || '');
    const imagePaths = Array.isArray(record?.imagePaths) ? record.imagePaths : [];
    const [videoLocalPath, imageLocalPaths] = await Promise.all([
      record?.videoPath
        ? downloadProtectedFile(record.videoPath).catch(() => '')
        : Promise.resolve(''),
      mapWithConcurrency(
        imagePaths,
        4,
        (imagePath) => downloadProtectedFile(imagePath).catch(() => ''),
      ),
    ]);
    const current = this.data.returnedDetailRecord;
    const currentId = String(current?.id || current?.work_order_no || '');
    if (!this.data.returnedDetailVisible || currentId !== expectedId) return;
    this.setData({
      'returnedDetailRecord.videoLocalPath': videoLocalPath,
      'returnedDetailRecord.imageItems': imagePaths.map((source, index) => ({
        source,
        localPath: imageLocalPaths[index] || '',
      })),
      returnedDetailMediaLoading: false,
    });
  },

  async previewReturnedQjglImage(e) {
    const index = Number(e?.currentTarget?.dataset?.index) || 0;
    const items = Array.isArray(this.data.returnedDetailRecord?.imageItems)
      ? this.data.returnedDetailRecord.imageItems
      : [];
    if (!items.length) return;

    let urls = items.map((item) => item.localPath).filter(Boolean);
    if (urls.length !== items.length) {
      wx.showLoading({ title: '加载图片', mask: true });
      const localPaths = await mapWithConcurrency(
        items,
        4,
        (item) => (
          item.localPath
            ? Promise.resolve(item.localPath)
            : downloadProtectedFile(item.source).catch(() => '')
        ),
      );
      wx.hideLoading();
      urls = localPaths.filter(Boolean);
      this.setData({
        'returnedDetailRecord.imageItems': items.map((item, itemIndex) => ({
          ...item,
          localPath: localPaths[itemIndex] || '',
        })),
      });
    }
    if (!urls.length) {
      wx.showToast({ title: '现场照片加载失败', icon: 'none' });
      return;
    }
    wx.previewImage({
      current: items[index]?.localPath || urls[0],
      urls,
    });
  },

  resubmitReturnedDetail(e) {
    const item = e?.currentTarget?.dataset?.item || this.data.returnedDetailItem;
    const id = item?.poolRecordId || item?.ckxsRecordId || item?.qjglRecordId;
    const type = item?.poolRecordType || (item?.qjglRecordId ? 'qjgl' : 'ckxs');
    if (!id || !['ckxs', 'qjgl'].includes(type)) {
      wx.showToast({ title: '缺少退回工单记录', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: `/pages/app/sc/${type.toUpperCase()}/index?editReturnedId=${encodeURIComponent(id)}`,
      success: () => this.closeReturnedWorkorderDetail(),
      fail: () => wx.showToast({ title: '打开原工单失败，请重试', icon: 'none' }),
    });
  },

  async openWorkorder(e) {
    const item = e?.currentTarget?.dataset?.item || {};

    if (item.sourceType === 'wifi-task') {
      this.openWorkorderCheckin(item);
      return;
    }

    const url = String(item.url || '').trim();
    if (!url) {
      wx.showToast({ title: '暂无工单入口', icon: 'none' });
      return;
    }

    wx.navigateTo({
      url,
      fail: () => {
        wx.showToast({ title: '页面跳转失败', icon: 'none' });
      },
    });
  },

  openWorkorderCheckin(item = {}) {
    if (!getValidLocation(item)) {
      wx.showToast({ title: '暂无点位坐标，无法打卡', icon: 'none' });
      return;
    }

    const distanceMeters = getDistanceMeters(this.data.userLocation, item);
    const distanceLabel = formatDistanceLabel(distanceMeters);
    this.setData({
      checkinVisible: true,
      checkinPendingRecord: item,
      checkinDistanceLabel: distanceLabel,
      checkinDistanceText: formatCheckinDistanceText(distanceLabel),
      checkinStatusText: CHECKIN_IDLE_TEXT,
      checkinStatusClass: 'idle',
      checkinTime: formatCheckinTime(),
    });
  },

  closeWorkorderCheckin() {
    if (this.data.checkinLoading) return;
    this.setData({
      checkinVisible: false,
      checkinPendingRecord: null,
      checkinDistanceLabel: '',
      checkinDistanceText: formatCheckinDistanceText(''),
      checkinStatusText: CHECKIN_IDLE_TEXT,
      checkinStatusClass: 'idle',
      checkinTime: '',
    });
  },

  async handleWorkorderCheckin() {
    if (this.data.checkinLoading) return;

    const item = this.data.checkinPendingRecord;
    if (!item) return;

    this.setData({
      checkinLoading: true,
      checkinStatusText: '正在获取当前位置...',
      checkinStatusClass: 'loading',
      checkinTime: formatCheckinTime(),
    });

    try {
      const userLocation = await this.getCurrentLocation();
      this.applyWorkorderLocation(userLocation);
      const distanceMeters = getDistanceMeters(userLocation, item);
      const distanceLabel = formatDistanceLabel(distanceMeters);
      const inRange =
        Number.isFinite(distanceMeters) && distanceMeters <= WORKORDER_CHECKIN_RADIUS_METERS;

      this.setData({
        userLocation,
        checkinDistanceLabel: distanceLabel,
        checkinDistanceText: formatCheckinDistanceText(distanceLabel),
        checkinStatusText: inRange ? '已进入 500 米打卡范围' : '未进入 500 米打卡范围',
        checkinStatusClass: inRange ? 'success' : 'error',
        checkinTime: formatCheckinTime(),
        checkinLoading: false,
      });

      if (!inRange) {
        wx.showToast({ title: '需在500米范围内打卡', icon: 'none' });
        return;
      }

      await this.openCheckedInWorkorderDetail(item);
    } catch (err) {
      this.setData({
        checkinStatusText: '定位失败，请检查定位授权后重试',
        checkinStatusClass: 'error',
        checkinLoading: false,
      });
      wx.showToast({ title: '定位失败', icon: 'none' });
    }
  },

  async openCheckedInWorkorderDetail(item = {}) {
    let detailRecord = item;
    if (item.pointId) {
      wx.showLoading({ title: '加载详情...' });
      try {
        const detail = await this.fetchWifiPointDetail(item.pointId);
        detailRecord = this.normalizeWifiPointDetailRecord(item, detail);
      } catch (err) {
        logWorkorderDebug('pointDetailOpenError', {
          pointId: item.pointId,
          statusCode: err?.statusCode || '',
          msg: err?.data?.msg || err?.data?.detail || err?.errMsg || '',
        });
        wx.showToast({ title: '真实详情加载失败', icon: 'none' });
        wx.hideLoading();
        return;
      } finally {
        wx.hideLoading();
      }
    }

    this.setData({
      checkinVisible: false,
      checkinPendingRecord: null,
      checkinLoading: false,
      detailVisible: true,
      detailRecord,
      detailFields: buildWifiDetailFields(detailRecord),
    });
  },

  onDetailMaskTap(e) {
    // 仅当点击遮罩层本身（而非内部详情内容）时才关闭
    if (e && e.target !== e.currentTarget) return;
    this.closeWorkorderDetail();
  },

  closeWorkorderDetail() {
    this.onsitePhoneCheckToken = (this.onsitePhoneCheckToken || 0) + 1;
    this.setData({
      detailVisible: false,
      detailRecord: null,
      detailFields: [],
      onsiteCompletionVisible: false,
      onsiteCustomerAtHome: true,
      onsiteCustomerName: '',
      onsitePhoneNumber: '',
      onsitePhoneChecking: false,
      onsitePhoneDuplicate: false,
      onsiteNotAtHomeReasons: [],
      onsiteNotAtHomeReasonItems: [
        { id: 'reason_1', label: '客户长期出差', checked: false },
        { id: 'reason_2', label: '客户走人户', checked: false },
        { id: 'reason_3', label: '客户出门买东西', checked: false },
        { id: 'reason_4', label: '客户已搬家', checked: false },
        { id: 'reason_5', label: '其他', checked: false },
      ],
      onsiteNotAtHomeOtherReason: '',
    });
  },

  navigateToWaterStorage() {
    cacheBoundWorkorderTask('ckxs', this.data.detailRecord);
    const query = buildBoundWorkorderQuery(this.data.detailRecord);
    wx.navigateTo({
      url: `/pages/app/sc/CKXS/index${query}`,
      fail: () => {
        wx.showToast({ title: '页面跳转失败', icon: 'none' });
      },
    });
  },

  openOnsiteCompletion() {
    this.onsitePhoneCheckToken = (this.onsitePhoneCheckToken || 0) + 1;
    this.setData({
      onsiteCompletionVisible: true,
      onsiteCustomerAtHome: true,
      onsiteCustomerName: '',
      onsitePhoneNumber: '',
      onsitePhoneChecking: false,
      onsitePhoneDuplicate: false,
      onsiteNotAtHomeReasons: [],
      onsiteNotAtHomeReasonItems: [
        { id: 'reason_1', label: '客户长期出差', checked: false },
        { id: 'reason_2', label: '客户走人户', checked: false },
        { id: 'reason_3', label: '客户出门买东西', checked: false },
        { id: 'reason_4', label: '客户已搬家', checked: false },
        { id: 'reason_5', label: '其他', checked: false },
      ],
      onsiteNotAtHomeOtherReason: '',
    });
  },

  closeOnsiteCompletion() {
    if (this.data.onsiteCompletionSubmitting) return;
    this.onsitePhoneCheckToken = (this.onsitePhoneCheckToken || 0) + 1;
    this.setData({
      onsiteCompletionVisible: false,
      onsiteCustomerAtHome: true,
      onsiteCustomerName: '',
      onsitePhoneNumber: '',
      onsitePhoneChecking: false,
      onsitePhoneDuplicate: false,
      onsiteNotAtHomeReasons: [],
      onsiteNotAtHomeReasonItems: [
        { id: 'reason_1', label: '客户长期出差', checked: false },
        { id: 'reason_2', label: '客户走人户', checked: false },
        { id: 'reason_3', label: '客户出门买东西', checked: false },
        { id: 'reason_4', label: '客户已搬家', checked: false },
        { id: 'reason_5', label: '其他', checked: false },
      ],
      onsiteNotAtHomeOtherReason: '',
    });
  },

  toggleOnsiteCustomerAtHome() {
    this.setData({ onsiteCustomerAtHome: !this.data.onsiteCustomerAtHome });
  },

  toggleOnsiteNotAtHomeReason(e) {
    const value = e?.currentTarget?.dataset?.value;
    if (!value) return;

    const cur = this.data.onsiteNotAtHomeReasonItems.find(item => item.label === value);
    if (!cur) return;

    // Toggle: if already selected → deselect; otherwise → select this one only
    const nextChecked = !cur.checked;

    const items = this.data.onsiteNotAtHomeReasonItems.map(item => ({
      ...item,
      checked: item.label === value ? nextChecked : false,
    }));

    const patch = {
      onsiteNotAtHomeReasonItems: items,
      onsiteNotAtHomeReasons: items.filter(i => i.checked).map(i => i.label),
    };

    // If unchecking '其他', also clear the other reason text
    if (value === '其他' && !nextChecked) {
      patch.onsiteNotAtHomeOtherReason = '';
    }

    this.setData(patch);
  },

  onOnsiteNotAtHomeOtherReasonInput(e) {
    this.setData({ onsiteNotAtHomeOtherReason: e?.detail?.value || '' });
  },

  onOnsiteCustomerNameInput(e) {
    this.setData({ onsiteCustomerName: e?.detail?.value || '' });
  },

  onOnsitePhoneNumberInput(e) {
    const value = e?.detail?.value || '';
    this.setData({ onsitePhoneNumber: value });
    this.scheduleOnsitePhoneDuplicateCheck(value);
  },

  async scheduleOnsitePhoneDuplicateCheck(value) {
    const phone = String(value || '').trim();
    const token = (this.onsitePhoneCheckToken || 0) + 1;
    this.onsitePhoneCheckToken = token;
    if (!isCompleteMobile(phone)) {
      this.setData({ onsitePhoneChecking: false, onsitePhoneDuplicate: false });
      return;
    }

    this.setData({ onsitePhoneChecking: true, onsitePhoneDuplicate: false });
    try {
      const result = await checkPhoneDuplicate(phone);
      if (
        token !== this.onsitePhoneCheckToken ||
        String(this.data.onsitePhoneNumber || '').trim() !== phone
      ) return;
      this.setData({
        onsitePhoneChecking: false,
        onsitePhoneDuplicate: result.duplicate,
      });
      if (result.duplicate) {
        wx.showToast({ title: getDuplicatePhoneMessage(phone, result), icon: 'none' });
      }
    } catch (error) {
      if (token !== this.onsitePhoneCheckToken) return;
      this.setData({ onsitePhoneChecking: false, onsitePhoneDuplicate: false });
      console.warn('[XCBJ] 手机号码自动查重失败:', error);
    }
  },

  async submitOnsiteCompletion() {
    if (this.data.onsiteCompletionSubmitting) return;

    const customerName = String(this.data.onsiteCustomerName || '').trim();
    const phoneNumber = String(this.data.onsitePhoneNumber || '').trim();
    const wifiDataId = Number(buildBoundWorkorderParams(this.data.detailRecord).wifiDataId);
    const siteAddress = buildWorkorderSiteAddress(this.data.detailRecord);
    if (!customerName) {
      wx.showToast({ title: '请输入客户姓名', icon: 'none' });
      return;
    }
    if (!phoneNumber) {
      wx.showToast({ title: '请输入客户办理号码', icon: 'none' });
      return;
    }
    if (!isCompleteMobile(phoneNumber)) {
      wx.showToast({ title: '请输入正确的11位手机号码', icon: 'none' });
      return;
    }
    if (!Number.isInteger(wifiDataId) || wifiDataId <= 0) {
      wx.showToast({ title: '缺少关联的WiFi数据', icon: 'none' });
      return;
    }

    wx.showLoading({ title: '提交校验中...' });
    try {
      const [duplicateResult, pointDuplicateResult] = await Promise.all([
        checkPhoneDuplicate(phoneNumber),
        checkWifiPointDuplicate(wifiDataId),
      ]);
      this.setData({ onsitePhoneDuplicate: duplicateResult.duplicate });
      if (duplicateResult.duplicate) {
        wx.showToast({
          title: getDuplicatePhoneMessage(phoneNumber, duplicateResult),
          icon: 'none',
        });
        return;
      }
      if (pointDuplicateResult.duplicate) {
        wx.showToast({
          title: getWifiPointDuplicateMessage(wifiDataId, pointDuplicateResult),
          icon: 'none',
        });
        return;
      }
    } catch (error) {
      console.error('[XCBJ] 提交前校验失败:', error);
      wx.showToast({ title: '提交校验失败，请稍后重试', icon: 'none' });
      return;
    } finally {
      wx.hideLoading();
    }

    this.setData({ onsiteCompletionSubmitting: true });
    wx.showLoading({ title: '提交中...' });
    try {
      const res = await request({
        url: '/sc_xcbj/',
        method: 'POST',
        data: {
          customer_name: customerName,
          phone_number: phoneNumber,
          wifi_data_id: wifiDataId,
          site_address: siteAddress,
        },
      });
      if (res.statusCode !== 200 && res.statusCode !== 201) {
        const message = res?.data?.msg || res?.data?.detail || '现场办结失败';
        wx.showToast({ title: message, icon: 'none' });
        return;
      }

      // 同步更新任务触客进度（不阻塞主流程）
      const record = this.data.detailRecord;
      this.updateVisitProgress(record?.taskId, record?.pointId, '已完成');

      this.setData({
        onsiteCompletionVisible: false,
        onsiteCustomerName: '',
        onsitePhoneNumber: '',
        onsitePhoneChecking: false,
        onsitePhoneDuplicate: false,
        detailVisible: false,
        detailRecord: null,
        detailFields: [],
      });
      this.onsitePhoneCheckToken = (this.onsitePhoneCheckToken || 0) + 1;
      wx.showToast({ title: '现场办结成功', icon: 'success' });
      await this.fetchWifiTaskWorkorders();
    } catch (err) {
      const message = err?.data?.msg || err?.data?.detail || err?.errMsg || '现场办结失败';
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ onsiteCompletionSubmitting: false });
    }
  },

  navigateToDiscardDrop() {
    cacheBoundWorkorderTask('qjgl', this.data.detailRecord);
    const query = buildBoundWorkorderQuery(this.data.detailRecord);
    wx.navigateTo({
      url: `/pages/app/sc/QJGL/index${query}`,
      fail: () => {
        wx.showToast({ title: '页面跳转失败', icon: 'none' });
      },
    });
  },

  async submitFooterNotAtHome() {
    if (this.data.onsiteCompletionSubmitting) return;

    const reasons = this.data.onsiteNotAtHomeReasons;
    const otherReason = String(this.data.onsiteNotAtHomeOtherReason || '').trim();
    if (reasons.includes('其他') && !otherReason) {
      wx.showToast({ title: '请输入其他原因', icon: 'none' });
      return;
    }
    if (!reasons.length) {
      wx.showToast({ title: '请选择客户不在家的原因', icon: 'none' });
      return;
    }

    // 触客状态：如果选了"其他"则使用自定义文本，否则使用选项标签
    const visitStatus = reasons[0] === '其他' ? `不在家（${otherReason}）` : `不在家（${reasons[0]}）`;

    this.setData({ onsiteCompletionSubmitting: true });
    wx.showLoading({ title: '提交中...' });
    try {
      const record = this.data.detailRecord;
      const success = await this.updateVisitProgress(record?.taskId, record?.pointId, visitStatus);

      if (!success) {
        wx.showToast({ title: '触客状态记录失败，请重试', icon: 'none' });
        return;
      }

      this.setData({
        onsiteCustomerAtHome: true,
        onsiteNotAtHomeReasons: [],
        onsiteNotAtHomeReasonItems: [
          { id: 'reason_1', label: '客户长期出差', checked: false },
          { id: 'reason_2', label: '客户走人户', checked: false },
          { id: 'reason_3', label: '客户出门买东西', checked: false },
          { id: 'reason_4', label: '客户已搬家', checked: false },
          { id: 'reason_5', label: '其他', checked: false },
        ],
        onsiteNotAtHomeOtherReason: '',
        detailVisible: false,
        detailRecord: null,
        detailFields: [],
      });
      wx.showToast({
        title: '已记录触客状态',
        icon: 'success',
      });
      await this.fetchWifiTaskWorkorders();
    } catch (err) {
      const message = err?.data?.msg || err?.data?.detail || err?.errMsg || '提交失败';
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ onsiteCompletionSubmitting: false });
    }
  },

  navigateToWorkorderPoint(e) {
    const location = getValidLocation(e?.currentTarget?.dataset);
    if (!location) {
      wx.showToast({ title: '暂无点位坐标', icon: 'none' });
      return;
    }

    // 导航只使用卡片经纬度，不读取地名、不重新定位、不调用逆地址解析。
    wx.openLocation({
      ...location,
      scale: 16,
      fail: () => {
        wx.showToast({ title: '导航打开失败', icon: 'none' });
      },
    });
  },

  noop() {},
});
