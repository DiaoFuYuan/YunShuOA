const themeBehavior = require('../../../utils/ui/themeBehavior');
const auth = require('../../../utils/session/auth');
const { buildTrustedFileUrl } = require('../../../utils/network/request');
const {
  createCoordinateCacheKey,
  getCachedPlaceNames,
  reverseGeocodePlaceName,
  setCachedPlaceNames,
} = require('../../../utils/map/mapServices');
const {
  POOL_MODULES,
  convertOpportunityToOnsiteCompletion,
  fetchOpportunityDetail,
  fetchOpportunityPool,
} = require('./opportunityPool');

const OPPORTUNITY_PLACE_CACHE_STORAGE = 'opportunityPool.placeNameCache';
const PLACE_NAME_CONCURRENCY = 4;

function mapWithConcurrency(items, limit, mapper) {
  const sourceItems = Array.isArray(items) ? items : [];
  if (!sourceItems.length) return Promise.resolve([]);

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

  return Promise.all(Array.from({ length: workerCount }, () => worker())).then(() => results);
}

function toFiniteNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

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

function getDistanceMeters(from, to) {
  const fromLatitude = toFiniteNumber(from?.latitude);
  const fromLongitude = toFiniteNumber(from?.longitude);
  const toLatitude = toFiniteNumber(to?.latitude);
  const toLongitude = toFiniteNumber(to?.longitude);
  if (
    fromLatitude === null ||
    fromLongitude === null ||
    toLatitude === null ||
    toLongitude === null
  ) return null;

  const earthRadius = 6371000;
  const toRadians = (degree) => (degree * Math.PI) / 180;
  const lat1 = toRadians(fromLatitude);
  const lat2 = toRadians(toLatitude);
  const deltaLat = toRadians(toLatitude - fromLatitude);
  const deltaLng = toRadians(toLongitude - fromLongitude);
  const halfChord =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(halfChord), Math.sqrt(1 - halfChord));
}

function formatDistanceLabel(distanceMeters) {
  if (!Number.isFinite(distanceMeters)) return '';
  if (distanceMeters < 1000) return `${Math.max(0, Math.round(distanceMeters))}米`;
  const distanceKm = distanceMeters / 1000;
  return `${distanceKm.toFixed(distanceKm < 10 ? 1 : 0).replace(/\.0$/, '')}公里`;
}

function withDistances(items, userLocation) {
  if (!userLocation) return items;
  return items.map((item) => ({
    ...item,
    distanceLabel: formatDistanceLabel(getDistanceMeters(userLocation, item)),
  }));
}

async function withResolvedPlaceNames(items) {
  const sourceItems = Array.isArray(items) ? items : [];
  const cache = getCachedPlaceNames(OPPORTUNITY_PLACE_CACHE_STORAGE);
  const seen = {};
  const uniqueItems = sourceItems.filter((item) => {
    const cacheKey = createCoordinateCacheKey(item);
    if (!cacheKey || seen[cacheKey]) return false;
    seen[cacheKey] = true;
    return true;
  });

  const results = await mapWithConcurrency(
    uniqueItems,
    PLACE_NAME_CONCURRENCY,
    (item) => reverseGeocodePlaceName(item, {
      cache,
      cacheStorageKey: OPPORTUNITY_PLACE_CACHE_STORAGE,
      radius: 200,
      pageSize: 1,
    }).catch(() => ({ cacheKey: createCoordinateCacheKey(item), placeName: '' })),
  );
  results.forEach(({ cacheKey, placeName }) => {
    if (cacheKey && placeName) cache[cacheKey] = placeName;
  });
  setCachedPlaceNames(cache, OPPORTUNITY_PLACE_CACHE_STORAGE);

  return sourceItems.map((item) => {
    const placeName = cache[createCoordinateCacheKey(item)];
    return placeName ? { ...item, placeName, title: placeName } : item;
  });
}

function getPoolModule(key) {
  return POOL_MODULES.find((item) => item.key === key) || POOL_MODULES[0];
}

function buildWorkorderTabs(items) {
  const rows = Array.isArray(items) ? items : [];
  return POOL_MODULES.map((moduleConfig) => ({
    key: moduleConfig.key,
    title: moduleConfig.title,
    count: rows.filter((item) => item.type === moduleConfig.key).length,
  }));
}

Page({
  behaviors: [themeBehavior],

  data: {
    loading: true,
    errorMessage: '',
    activeWorkorderTab: 'water-storage',
    activeWorkorderTitle: '已蓄水工单',
    workorderTabs: buildWorkorderTabs([]),
    items: [],
    visibleItems: [],
    userLocation: null,
    detailVisible: false,
    detailLoading: false,
    detailRecord: null,
    detailMode: '',
    ckxsDetailRecord: null,
    ckxsDetailWifiInfo: null,
    qjglDetailRecord: null,
    qjglDetailPointInfo: null,
    qjglMediaLoading: false,
    convertingRecordId: '',
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack({ delta: 1 });
      return;
    }
    wx.switchTab({ url: '/pages/home/index' });
  },

  onLoad() {
    this.loadOpportunityPool();
  },

  onPullDownRefresh() {
    this.loadOpportunityPool().finally(() => wx.stopPullDownRefresh());
  },

  async loadOpportunityPool() {
    this.setData({ loading: true, errorMessage: '' });
    try {
      const sourceItems = await fetchOpportunityPool();
      const [userLocation, namedItems] = await Promise.all([
        this.getCurrentLocation().catch(() => null),
        withResolvedPlaceNames(sourceItems),
      ]);
      const items = withDistances(namedItems, userLocation);
      this.setData({
        items,
        userLocation,
        workorderTabs: buildWorkorderTabs(items),
        loading: false,
      }, () => this.applyWorkorderTab());
    } catch (error) {
      this.setData({
        loading: false,
        errorMessage: error?.message || '商机池加载失败',
        visibleItems: [],
      });
    }
  },

  onWorkorderTabTap(e) {
    const activeWorkorderTab = String(e?.currentTarget?.dataset?.key || '');
    if (!activeWorkorderTab || activeWorkorderTab === this.data.activeWorkorderTab) return;
    const moduleConfig = getPoolModule(activeWorkorderTab);
    this.setData({
      activeWorkorderTab,
      activeWorkorderTitle: moduleConfig.listTitle,
    }, () => this.applyWorkorderTab());
  },

  applyWorkorderTab() {
    const { activeWorkorderTab, items } = this.data;
    const visibleItems = items.filter((item) => item.type === activeWorkorderTab);
    this.setData({ visibleItems });
  },

  retryLoad() {
    this.loadOpportunityPool();
  },

  getCurrentLocation() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        type: 'gcj02',
        success: ({ latitude, longitude }) => resolve({ latitude, longitude }),
        fail: reject,
      });
    });
  },

  async openWorkorderDetail(e) {
    const item = e?.currentTarget?.dataset?.item;
    if (!item || this.data.detailLoading) return;

    this.setData({ detailLoading: true });
    wx.showLoading({ title: '加载详情', mask: true });
    try {
      const detailRecord = await fetchOpportunityDetail(item);
      const moduleConfig = getPoolModule(detailRecord.type);
      const detailMode = detailRecord.type === 'water-storage' ? 'ckxs' : 'qjgl';
      const ckxsDetail = detailMode === 'ckxs'
        ? moduleConfig.buildDetailViewModel(detailRecord)
        : null;
      const qjglDetail = detailMode === 'qjgl'
        ? moduleConfig.buildDetailViewModel(detailRecord)
        : null;
      this.setData({
        detailVisible: true,
        detailRecord,
        detailMode,
        ckxsDetailRecord: ckxsDetail?.record || null,
        ckxsDetailWifiInfo: ckxsDetail?.wifiInfo || null,
        qjglDetailRecord: qjglDetail?.record || null,
        qjglDetailPointInfo: qjglDetail?.pointInfo || null,
        qjglMediaLoading: Boolean(
          qjglDetail?.record?.videoPath || qjglDetail?.record?.imagePaths?.length,
        ),
      });
      if (ckxsDetail?.record?.app_imgs_path) {
        this.loadCkxsDetailImage(ckxsDetail.record);
      }
      if (qjglDetail) {
        this.loadQjglDetailMedia(qjglDetail.record);
      }
    } catch (error) {
      wx.showToast({ title: error?.message || '工单详情加载失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ detailLoading: false });
    }
  },

  closeWorkorderDetail(options = false) {
    const force = options === true;
    if (this.data.convertingRecordId && !force) return;
    this.setData({
      detailVisible: false,
      detailRecord: null,
      detailMode: '',
      ckxsDetailRecord: null,
      ckxsDetailWifiInfo: null,
      qjglDetailRecord: null,
      qjglDetailPointInfo: null,
      qjglMediaLoading: false,
    });
  },

  confirmConvertOpportunity(e) {
    const item = e?.currentTarget?.dataset?.item || this.data.detailRecord;
    if (!item || this.data.convertingRecordId) return;
    wx.showModal({
      title: '商机转化',
      content: '工单转化后将不可更改，请确认是否转化。',
      confirmText: '确认转化',
      confirmColor: '#2563eb',
      success: (res) => {
        if (res.confirm) this.convertOpportunity(item);
      },
    });
  },

  async convertOpportunity(item = {}) {
    const recordKey = String(item.id || item.recordId || '');
    if (!recordKey || this.data.convertingRecordId) return;

    this.setData({ convertingRecordId: recordKey });
    wx.showLoading({ title: '正在转化', mask: true });
    let converted = false;
    try {
      await convertOpportunityToOnsiteCompletion(item);
      this.closeWorkorderDetail(true);
      await this.loadOpportunityPool();
      converted = true;
    } catch (error) {
      wx.showToast({ title: error?.message || '商机转化失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ convertingRecordId: '' });
    }
    if (converted) wx.showToast({ title: '商机转化成功', icon: 'success' });
  },

  async loadCkxsDetailImage(record) {
    const expectedId = String(record?.id || record?.work_order_no || '');
    try {
      const tempPath = await downloadProtectedFile(record.app_imgs_path);
      const current = this.data.ckxsDetailRecord;
      const currentId = String(current?.id || current?.work_order_no || '');
      if (!this.data.detailVisible || currentId !== expectedId) return;
      this.setData({ 'ckxsDetailRecord._appImgLocalPath': tempPath });
    } catch (error) {
      // 图片仍保留附件入口，下载失败时由点击动作给出提示。
    }
  },

  async previewCkxsAppImage() {
    const record = this.data.ckxsDetailRecord;
    if (!record?.app_imgs_path) return;
    let imageUrl = Reflect.get(record, '_appImgLocalPath');
    if (!imageUrl) {
      wx.showLoading({ title: '加载附件', mask: true });
      try {
        imageUrl = await downloadProtectedFile(record.app_imgs_path);
        this.setData({ 'ckxsDetailRecord._appImgLocalPath': imageUrl });
      } catch (error) {
        wx.showToast({ title: error?.message || '图片加载失败', icon: 'none' });
        return;
      } finally {
        wx.hideLoading();
      }
    }
    wx.previewImage({ urls: [imageUrl], current: imageUrl });
  },

  async openCkxsInquiryFile() {
    const record = this.data.ckxsDetailRecord;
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

  async loadQjglDetailMedia(record) {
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
    const current = this.data.qjglDetailRecord;
    const currentId = String(current?.id || current?.work_order_no || '');
    if (!this.data.detailVisible || currentId !== expectedId) return;
    this.setData({
      'qjglDetailRecord.videoLocalPath': videoLocalPath,
      'qjglDetailRecord.imageItems': imagePaths.map((source, index) => ({
        source,
        localPath: imageLocalPaths[index] || '',
      })),
      qjglMediaLoading: false,
    });
  },

  async previewQjglDetailImage(e) {
    const index = Number(e?.currentTarget?.dataset?.index) || 0;
    const items = Array.isArray(this.data.qjglDetailRecord?.imageItems)
      ? this.data.qjglDetailRecord.imageItems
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
        'qjglDetailRecord.imageItems': items.map((item, itemIndex) => ({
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

  navigateToWorkorderPoint(e) {
    const item = e?.currentTarget?.dataset?.item || {};
    const latitude = toFiniteNumber(item.latitude);
    const longitude = toFiniteNumber(item.longitude);
    if (latitude === null || longitude === null) {
      wx.showToast({ title: '暂无点位坐标', icon: 'none' });
      return;
    }

    wx.openLocation({
      latitude,
      longitude,
      name: item.title || '工单点位',
      address: item.serviceCenter || item.district || '',
      scale: 16,
      fail: () => wx.showToast({ title: '导航打开失败', icon: 'none' }),
    });
  },

  noop() {},

  onShareAppMessage() {
    return { title: '商机池', path: '/pages/home/sjc_data/index' };
  },
});
