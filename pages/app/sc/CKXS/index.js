const returnedRecord = require("../../../../utils/workOrder/returnedRecord");
const auth = require("../../../../utils/session/auth");
const { request, uploadFile, buildTrustedFileUrl } = require("../../../../utils/network/request");
const {
  filterRecordsCreatedByUser,
  getCurrentUserPhone,
} = require("../../../../utils/workOrder/workOrderOwnership");
const {
  checkWifiPointDuplicate,
  getWifiPointDuplicateMessage,
} = require("../../../../utils/workOrder/wifiWorkOrderDuplicateCheck");

// ── Constants ──────────────────────────────────────────────
const CARRIER_OPTIONS = ["电信", "联通", "广电"];

const STATUS_OPTIONS = [
  { label: "全部", value: "" },
  { label: "待处理", value: "待处理" },
  { label: "已通过", value: "已通过" },
  { label: "已完结", value: "已完结" },
  { label: "已拒绝", value: "已拒绝" },
  { label: "待管理员审批", value: "待管理员审批" },
];

const PAGE_SIZE = 20;
const MAX_APP_IMAGE_SIZE_MB = 5;
const BOUND_WORKORDER_TASK_STORAGE_KEY = "workorder.boundWifiData";
const PENDING_POLL_INTERVAL_MS = 3000;
const PENDING_POLL_TIMEOUT_MS = 60000;
const PENDING_POLL_PAGE_SIZE = 20;

// ── Helpers ────────────────────────────────────────────────

function padNumber(value) {
  return String(value).padStart(2, "0");
}

function formatDate(date = new Date()) {
  return [
    date.getFullYear(),
    padNumber(date.getMonth() + 1),
    padNumber(date.getDate()),
  ].join("-");
}

function formatDateTime(date = new Date()) {
  return `${formatDate(date)} ${[
    padNumber(date.getHours()),
    padNumber(date.getMinutes()),
    padNumber(date.getSeconds()),
  ].join(":")}`;
}

/**
 * 生成工单号，格式: sc_ckxs_YYYYMMDDHHmmssXX（XX 为随机两位数）
 */
function generateWorkOrderNo(date = new Date()) {
  const ts = [
    date.getFullYear(),
    padNumber(date.getMonth() + 1),
    padNumber(date.getDate()),
    padNumber(date.getHours()),
    padNumber(date.getMinutes()),
    padNumber(date.getSeconds()),
  ].join("");
  const suffix = padNumber(Math.floor(Math.random() * 100));
  return `SC_CKXS_${ts}${suffix}`;
}

function isValidMobile(value) {
  return /^1\d{10}$/.test(String(value || "").trim());
}

function extractApiErrorMessage(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  if (data.message) return data.message;
  if (data.msg) return data.msg;
  if (data.detail) return data.detail;
  return "";
}

function normalizeNumberText(value) {
  return String(value || "").trim();
}

function formatDateAsSubmitDateTime(dateText) {
  const text = String(dateText || "").trim();
  return text ? `${text}T00:00:00` : undefined;
}

function toNumberOrUndefined(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : undefined;
}

function formatFileSize(size) {
  const value = Number(size);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value < 1024) return `${value}B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)}KB`;
  return `${(value / 1024 / 1024).toFixed(1)}MB`;
}

function getStatusClass(status) {
  const map = {
    "待处理": "status-pending",
    "待管理员审批": "status-processing",
    "已拒绝": "status-rejected",
    "已通过": "status-done",
    "已蓄水": "status-done",
    已完结: "status-done",
  };
  return map[status] || "status-pending";
}

function formatTimeDisplay(dateStr) {
  if (!dateStr) return "";
  return String(dateStr).replace("T", " ").slice(0, 16);
}

function getDataObject(data) {
  if (!data) return null;
  if (data.data && typeof data.data === "object" && !Array.isArray(data.data)) {
    return data.data;
  }
  if (typeof data === "object" && !Array.isArray(data)) return data;
  return null;
}

function getAssociatedWifiDataId(record = {}) {
  const nestedWifiData = record.sc_wifi_data || record.wifi_data || record.wifiData || {};
  const value = record.wifi_data_id ?? record.wifiDataId ?? nestedWifiData.id;
  return value === undefined || value === null ? "" : String(value).trim();
}

function formatAssociatedWifiValue(value) {
  if (value === 0) return "0";
  if (value === undefined || value === null) return "-";
  return String(value).trim() || "-";
}

function normalizeAssociatedWifiInfo(record = {}) {
  const nestedWifiData = record.sc_wifi_data || record.wifi_data || record.wifiData || {};
  const source = { ...record, ...nestedWifiData };
  return {
    wifiOperator: formatAssociatedWifiValue(source.wifi_operator ?? source.wifiOperator),
    longitude: formatAssociatedWifiValue(source.longitude ?? source.lng ?? source.lon),
    latitude: formatAssociatedWifiValue(source.latitude ?? source.lat),
    gridId: formatAssociatedWifiValue(source.grid_id ?? source.gridId),
    microGridId: formatAssociatedWifiValue(source.micro_grid_id ?? source.microGridId),
    connectedDevices: formatAssociatedWifiValue(
      source.connected_devices ?? source.connectedDevices,
    ),
    concentrationPeriod: formatAssociatedWifiValue(
      source.concentration_period ?? source.concentrationPeriod,
    ),
  };
}

function hasAssociatedWifiInfo(info) {
  if (!info) return false;
  return [
    info.wifiOperator,
    info.longitude,
    info.latitude,
    info.gridId,
    info.microGridId,
    info.connectedDevices,
    info.concentrationPeriod,
  ].some((value) => value !== "-");
}

function isImageFileExt(filePath) {
  if (!filePath) return false;
  const ext = String(filePath).split(".").pop().toLowerCase();
  const imageExts = ["jpg", "jpeg", "png", "gif", "webp", "bmp"];
  return imageExts.includes(ext);
}

function getFileNameFromPath(filePath) {
  if (!filePath) return "";
  return String(filePath).split("/").pop() || "";
}

/**
 * Enrich a record with pre-computed display properties for WXML.
 * WXML cannot call JS functions with arguments, so we pre-compute.
 */
function enrichRecord(record) {
  if (!record) return record;
  const appImgsPath = record.app_imgs_path || record.app_video_path || "";
  const customerIntention = record.new_customer_intent || record.customer_intention || "";
  const workOrderStatus = String(record.work_order_status || "").trim();
  const returnReason = String(record.return_reason ?? record.returnReason ?? "").trim();
  return {
    ...record,
    _returned: returnedRecord.isReturned(record),
    app_imgs_path: appImgsPath,
    new_customer_intent: customerIntention,
    customer_intention: customerIntention,
    _statusClass: getStatusClass(workOrderStatus),
    _showReturnReason: workOrderStatus === "已拒绝" || workOrderStatus === "重复拒绝",
    _returnReasonDisplay: returnReason || "暂无原因",
    _createTimeDisplay: formatTimeDisplay(record.create_time),
    _updateTimeDisplay: formatTimeDisplay(record.update_time),
    _nextAppointmentDisplay: formatTimeDisplay(record.next_appointment_time),
    _appImgFileName: getFileNameFromPath(appImgsPath),
    _inquiryIsImage: isImageFileExt(record.inquiry_comparison_path),
    _inquiryFileName: getFileNameFromPath(record.inquiry_comparison_path),
  };
}

/**
 * 通过 wx.downloadFile 携带鉴权 token 下载受保护的文件到本地临时路径。
 * 小程序 `<image>` 组件无法携带自定义请求头，因此必须走 downloadFile 方案。
 */
function downloadAuthFile(fileUrl) {
  const token = auth.getToken();
  if (!token) return Promise.reject(new Error("未登录"));

  const finalUrl = buildTrustedFileUrl(fileUrl);

  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: finalUrl,
      header: { Authorization: `Bearer ${token}` },
      success: (res) => {
        if (res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath);
        } else {
          reject(new Error(`下载失败 (${res.statusCode})`));
        }
      },
      fail: (err) => {
        reject(err);
      },
    });
  });
}

// ── Form Data ──────────────────────────────────────────────

function createInitialFormData() {
  return {
    contact_phone: "",
    contact_name: "",
    contact_address: "",
    contact_latitude: "",
    contact_longitude: "",
    unit_door_number: "",
    number_attribution: "",
    package_tier: "",
    actual_consumption: "",
    broadband_member_count: "",
    next_appointment_time: "",
    appointment_package_remark: "",
    // file temp paths (local, before upload)
    app_screenshot_temp_path: "",
    app_screenshot_thumb_path: "",
    app_screenshot_name: "",
    compare_file_path: "",
    compare_file_name: "",
    compare_file_size: "",
    customer_intention: "",
    supplementary_info: "",
  };
}

function decodeOptionText(value) {
  if (value === undefined || value === null) return "";
  try {
    return decodeURIComponent(String(value));
  } catch (e) {
    return String(value);
  }
}

function buildBoundWorkorderTask(options = {}) {
  const wifiDataId = decodeOptionText(options.wifiDataId || options.wifi_data_id);
  if (!wifiDataId) return null;
  const longitude = decodeOptionText(options.longitude);
  const latitude = decodeOptionText(options.latitude);
  const coordinate = [longitude, latitude].filter(Boolean).join(", ");
  return {
    wifiDataId,
    taskId: decodeOptionText(options.taskId || options.task_id),
    villageId: decodeOptionText(options.villageId || options.village_id) || "-",
    longitude: longitude || "-",
    latitude: latitude || "-",
    coordinate: coordinate || "-",
    wifiOperator: decodeOptionText(options.wifiOperator || options.wifi_operator) || "-",
  };
}

function consumeCachedBoundWorkorderTask(target) {
  try {
    const cached = wx.getStorageSync(BOUND_WORKORDER_TASK_STORAGE_KEY);
    wx.removeStorageSync(BOUND_WORKORDER_TASK_STORAGE_KEY);
    if (!cached || cached.target !== target) return null;
    const createdAt = Number(cached.createdAt || 0);
    if (createdAt && Date.now() - createdAt > 5 * 60 * 1000) return null;
    return buildBoundWorkorderTask(cached);
  } catch (e) {
    return null;
  }
}

/**
 * 同步蓄水提交后的任务触客进度，由后端更新 task_progress_detail 状态。
 */
async function updateVisitProgress(taskId, pointId, visitStatus) {
  if (!taskId || !pointId || !visitStatus) return;

  let visitCount = "第一次";
  try {
    const getRes = await request({
      url: `/sc_wifi_tasklist/${taskId}/progress`,
      method: "GET",
    });
    const progress = getRes?.data?.data || getRes?.data || {};
    const pointProgress = progress[String(pointId)] || {};
    const keys = Object.keys(pointProgress);
    if (keys.length > 0) {
      const countMap = { "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
      let maxNum = 0;
      keys.forEach((key) => {
        const matched = key.match(/^第([一二三四五六七八九]+)次$/);
        if (matched) maxNum = Math.max(maxNum, countMap[matched[1]] || 0);
      });
      const nums = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
      visitCount = `第${nums[maxNum + 1] || String(maxNum + 1)}次`;
    }
  } catch (_) {
    // 历史记录读取失败时仍按首次触客同步，由后端决定最终状态。
  }

  try {
    await request({
      url: `/sc_wifi_tasklist/${taskId}/progress`,
      method: "PUT",
      data: { point_id: String(pointId), visit_count: visitCount, visit_status: visitStatus },
    });
  } catch (_) {
    // 蓄水主记录已保存；同步失败可由后端补偿处理。
  }
}

function createEmptyEditFormData() {
  return {
    contact_phone: "",
    contact_name: "",
    contact_address: "",
    unit_door_number: "",
    number_attribution: "",
    package_tier: "",
    actual_consumption: "",
    broadband_member_count: "",
    next_appointment_time: "",
    appointment_package_remark: "",
    supplementary_info: "",
  };
}

// ── Page ───────────────────────────────────────────────────

Page({
  data: {
    // Tab
    currentTab: "sjlr",

    // ── Form (SJLR) ──
    carrierOptions: CARRIER_OPTIONS,
    formData: createInitialFormData(),
    boundWorkorderTask: null,
    today: formatDate(),
    operatorPhone: "",
    operatorType: "公司自有员工",
    submitting: false,
    uploading: false,

    // ── List (SJGD) ──
    records: [],
    total: 0,
    totalPages: 0,
    pagesArray: [],
    pageNum: 1,
    loading: false,
    searchKeyword: "",
    statusFilter: "",
    filterPickerIndex: 0,
    filterPickerVisible: false,
    statusOptions: STATUS_OPTIONS,
    statusCounts: {}, // { "待处理": 3, "处理中": 5, ... }

    // ── Detail ──
    detailVisible: false,
    detailRecord: null,
    detailScrollHeight: 0,
    detailWifiInfo: null,
    detailWifiLoading: false,
    detailWifiError: "",

    // ── File Viewer ──
    fileViewerVisible: false,
    fileViewerUrl: "",
    fileViewerName: "",

    // ── Edit ──
    editing: false,
    editFormData: createEmptyEditFormData(),
    saving: false,
    deleting: false,
    // file handling in edit mode
    editAppScreenshotTempPath: "",
    editAppScreenshotThumbPath: "",
    editAppScreenshotName: "",
    editCompareFilePath: "",
    editCompareFileName: "",
    editCompareFileSize: "",
    editUploading: false,
  },

  // ── Lifecycle ──────────────────────────────────────────

  onLoad(options = {}) {
    const userInfo = auth.getUserInfo() || {};
    this.setData({
      operatorPhone: userInfo.phonenumber || userInfo.phone || "",
      operatorType: userInfo.user_type || userInfo.userType || "公司自有员工",
      boundWorkorderTask: buildBoundWorkorderTask(options) || consumeCachedBoundWorkorderTask("ckxs"),
    });
    if (options.editReturnedId) this.openReturnedEditor(options.editReturnedId);
  },

  async openReturnedEditor(id) {
    this.setData({ currentTab: "sjgd" });
    wx.showLoading({ title: "读取原工单…" });
    try {
      const record = await returnedRecord.readRecord("ckxs", id);
      if (!returnedRecord.isReturned(record)) throw new Error("工单状态已更新，请刷新查看");
      this.openDetail(record);
      this.enterEditMode();
    } catch (error) {
      wx.showToast({ title: error.message || "读取原工单失败", icon: "none" });
    } finally {
      wx.hideLoading();
    }
  },

  onShow() {
    // refresh list when switching back to list tab
    if (this.data.currentTab === "sjgd" && auth.isLoggedIn()) {
      this.fetchRecords(true);
    }
  },

  onHide() {
    this.stopPendingRecordsPolling();
  },

  onUnload() {
    this.stopPendingRecordsPolling();
  },

  // ── Tab Switching ──────────────────────────────────────

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.currentTab) return;

    this.setData({ currentTab: tab });

    if (tab === "sjgd" && auth.isLoggedIn()) {
      this.fetchRecords(true);
    }
  },

  handleBack() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  // ════════════════════════════════════════════════════════
  //  TAB: 商机录入管理 (SJLR) — Form
  // ════════════════════════════════════════════════════════

  onInputChange(e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    const value = e.detail.value;
    this.setData({ [`formData.${key}`]: value });
  },

  onCarrierChange(e) {
    this.setData({ "formData.number_attribution": e.detail.value });
  },

  onIntentionChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    this.setData({ "formData.customer_intention": values[values.length - 1] || "" });
  },

  onAppointmentDateChange(e) {
    this.setData({ "formData.next_appointment_time": e.detail.value });
  },

  // ── Address Picker ─────────────────────────────────────

  handleAddressTap() {
    if (typeof wx.chooseLocation !== "function") {
      wx.showToast({ title: "当前微信版本不支持地图选点", icon: "none" });
      return;
    }

    wx.chooseLocation({
      success: (res) => {
        const address = [res.address, res.name].filter(Boolean).join(" ");
        this.setData({
          "formData.contact_address": address || res.name || res.address || "",
          "formData.contact_latitude": String(res.latitude || ""),
          "formData.contact_longitude": String(res.longitude || ""),
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "地图选点失败，请手动输入地址", icon: "none" });
      },
    });
  },

  // ── App Image ────────────────────────────────────────

  chooseAppScreenshot() {
    wx.showActionSheet({
      itemList: ["拍照", "从相册选择"],
      success: (res) => {
        if (res.tapIndex === 0) {
          this.chooseAppImage("camera");
        } else if (res.tapIndex === 1) {
          this.chooseAppImage("album");
        }
      },
    });
  },

  chooseAppImage(sourceType) {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: [sourceType],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const tempFilePath = file?.tempFilePath || "";
        if (!tempFilePath) return;
        const fileSizeMB = (file.size || 0) / (1024 * 1024);
        if (fileSizeMB > MAX_APP_IMAGE_SIZE_MB) {
          wx.showToast({ title: `图片大小 ${fileSizeMB.toFixed(1)}MB，不能超过${MAX_APP_IMAGE_SIZE_MB}MB`, icon: "none", duration: 2500 });
          return;
        }
        this.setData({
          "formData.app_screenshot_temp_path": tempFilePath,
          "formData.app_screenshot_thumb_path": tempFilePath,
          "formData.app_screenshot_name": tempFilePath.split("/").pop() || "APP关键信息图片",
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        console.error("[CKXS] 选择APP图片失败:", error);
        wx.showToast({ title: message || "选择图片失败", icon: "none", duration: 2500 });
      },
    });
  },

  previewAppScreenshot() {
    const imagePath = this.data.formData.app_screenshot_temp_path;
    if (!imagePath) return;
    wx.previewImage({ urls: [imagePath], current: imagePath });
  },

  removeAppScreenshot() {
    this.setData({
      "formData.app_screenshot_temp_path": "",
      "formData.app_screenshot_thumb_path": "",
      "formData.app_screenshot_name": "",
    });
  },

  // ── Inquiry Comparison File ────────────────────────────

  chooseCompareFile() {
    wx.showActionSheet({
      itemList: ["拍照上传图片", "从相册选择图片", "选择文件"],
      success: (res) => {
        if (res.tapIndex === 0) {
          this.chooseCompareImage("camera");
        } else if (res.tapIndex === 1) {
          this.chooseCompareImage("album");
        } else if (res.tapIndex === 2) {
          this.chooseCompareDocument();
        }
      },
    });
  },

  chooseCompareImage(sourceType) {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: [sourceType],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const filePath = file?.tempFilePath || "";
        if (!filePath) return;
        this.setData({
          "formData.compare_file_path": filePath,
          "formData.compare_file_name": file.name || filePath.split("/").pop() || "问查算比单图片",
          "formData.compare_file_size": formatFileSize(file.size),
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: message || "选择图片失败", icon: "none" });
      },
    });
  },

  chooseCompareDocument() {
    if (typeof wx.chooseMessageFile !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择文件", icon: "none" });
      return;
    }

    wx.chooseMessageFile({
      count: 1,
      type: "file",
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file?.path) return;
        this.setData({
          "formData.compare_file_path": file.path,
          "formData.compare_file_name": file.name || "问查算比单",
          "formData.compare_file_size": formatFileSize(file.size),
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择文件失败", icon: "none" });
      },
    });
  },

  removeCompareFile() {
    this.setData({
      "formData.compare_file_path": "",
      "formData.compare_file_name": "",
      "formData.compare_file_size": "",
    });
  },

  // ── Validation ─────────────────────────────────────────

  validateForm() {
    const { formData } = this.data;
    const requiredFields = [
      { key: "contact_phone", label: "关键人手机号" },
      { key: "contact_name", label: "关键人姓名" },
      { key: "contact_address", label: "关键人住址" },
      { key: "number_attribution", label: "号码归属" },
      { key: "package_tier", label: "套餐档次" },
      { key: "broadband_member_count", label: "宽带成员数" },
      { key: "next_appointment_time", label: "预约下次办理" },
      { key: "customer_intention", label: "客户意向" },
      { key: "app_screenshot_temp_path", label: "APP图片", action: "上传" },
      { key: "compare_file_path", label: "问查算比单", action: "上传" },
    ];

    for (let i = 0; i < requiredFields.length; i++) {
      const item = requiredFields[i];
      if (!String(formData[item.key] || "").trim()) {
        return { valid: false, message: `请${item.action || "填写"}${item.label}` };
      }
    }

    if (!isValidMobile(formData.contact_phone)) {
      return { valid: false, message: "请输入正确的关键人手机号" };
    }

    const actualConsumption = normalizeNumberText(formData.actual_consumption);
    if (actualConsumption && !/^\d+(\.\d{1,2})?$/.test(actualConsumption)) {
      return { valid: false, message: "实际消费请输入数字，最多两位小数" };
    }

    const broadbandMemberCount = normalizeNumberText(formData.broadband_member_count);
    if (!/^\d+$/.test(broadbandMemberCount)) {
      return { valid: false, message: "宽带成员数请输入整数" };
    }

    return { valid: true, message: "" };
  },

  // ── Submit ─────────────────────────────────────────────

  getPollingSubmitterPhone() {
    const userInfo = auth.getUserInfo() || {};
    return String(
      userInfo.phonenumber || userInfo.phone || this.data.operatorPhone || "",
    ).trim();
  },

  async fetchPollingRows({
    submitterPhone,
    workOrderStatus = "",
    pageNum = 1,
    collectedRows = [],
    targetRecordIds = null,
  }) {
    const params = {
      submitter_phone: submitterPhone,
      page_num: pageNum,
      page_size: PENDING_POLL_PAGE_SIZE,
    };
    if (workOrderStatus) params.work_order_status = workOrderStatus;

    const res = await request({
      url: "/sc_ckxs/",
      method: "GET",
      data: params,
    });
    if (res.statusCode !== 200) {
      throw new Error(
        extractApiErrorMessage(res?.data) ||
          `结果轮询失败 (HTTP ${res.statusCode})`,
      );
    }

    const body = res.data || {};
    const pageRows = Array.isArray(body.rows) ? body.rows : [];
    const nextRows = collectedRows.concat(pageRows);
    const foundAllTargets =
      targetRecordIds &&
      Array.from(targetRecordIds).every((recordId) =>
        nextRows.some(
          (record) => String(record?.id ?? "").trim() === recordId,
        ),
      );
    if (foundAllTargets) return nextRows;

    const total = Number(body.total);
    const hasKnownMore =
      Number.isFinite(total) && total > 0 && nextRows.length < total;
    const hasUnknownMore =
      (!Number.isFinite(total) || total <= 0) &&
      pageRows.length === PENDING_POLL_PAGE_SIZE;
    if (!hasKnownMore && !hasUnknownMore) return nextRows;

    return this.fetchPollingRows({
      submitterPhone,
      workOrderStatus,
      pageNum: pageNum + 1,
      collectedRows: nextRows,
      targetRecordIds,
    });
  },

  stopPendingRecordsPolling() {
    if (this.pendingPollTimer) {
      clearInterval(this.pendingPollTimer);
    }
    if (this.pendingPollTimeout) {
      clearTimeout(this.pendingPollTimeout);
    }
    this.pendingPollTimer = null;
    this.pendingPollTimeout = null;
    this.pendingPollingInFlight = false;
    this.pendingRecordsById = new Map();
    this.pendingPollingToken = (this.pendingPollingToken || 0) + 1;
  },

  notifyPollingResults(records) {
    const rejectedRecords = records.filter((record) =>
      returnedRecord.isReturned(record),
    );
    const failedRecords = records.filter(
      (record) =>
        !rejectedRecords.includes(record) && String(record?.error_msg || "").trim(),
    );
    const successCount = records.length - rejectedRecords.length - failedRecords.length;
    const showSuccessToast = () => {
      if (successCount <= 0) return;
      wx.showToast({
        title: successCount === 1 ? "审核通过" : `${successCount}条工单审核通过`,
        icon: "success",
      });
    };

    const showOtherFailures = () => {
      if (failedRecords.length === 0) {
        showSuccessToast();
        return;
      }

      const content = failedRecords
        .map((record) => {
          const message = String(record.error_msg || "").trim();
          if (failedRecords.length === 1) return message;
          return `${record.work_order_no || record.id || "工单"}：${message}`;
        })
        .join("\n");
      wx.showModal({
        title: "提交失败",
        content,
        showCancel: false,
        success: showSuccessToast,
        fail: showSuccessToast,
      });
    };

    if (rejectedRecords.length > 0) {
      this.showRejectedPollingResults(rejectedRecords, 0, showOtherFailures);
      return;
    }
    showOtherFailures();
  },

  showRejectedPollingResults(records, index = 0, onComplete = () => {}) {
    const record = records[index];
    if (!record) {
      onComplete();
      return;
    }

    const returnReason = String(record.return_reason ?? record.returnReason ?? "").trim();
    wx.showModal({
      title: "审核未通过",
      content: `审核未通过，原因：${returnReason || "暂无原因"}`,
      confirmText: "去编辑",
      cancelText: "稍后处理",
      success: async (res) => {
        if (res.confirm) {
          await this.openReturnedEditor(record.id);
          return;
        }
        this.showRejectedPollingResults(records, index + 1, onComplete);
      },
      fail: () => this.showRejectedPollingResults(records, index + 1, onComplete),
    });
  },

  ensurePendingRecordsPolling() {
    if (this.pendingPollTimer || this.pendingPollingInFlight) return;
    this.startPendingRecordsPolling(this.getPollingSubmitterPhone());
  },

  startPendingRecordsPolling(submitterPhone, initialRecord = null) {
    this.stopPendingRecordsPolling();

    const phone = String(submitterPhone || "").trim();
    if (!phone) {
      console.warn("[CKXS] 缺少提交人手机号，无法启动待处理工单轮询");
      return;
    }

    const initialRecordId = String(initialRecord?.id ?? "").trim();
    if (
      initialRecordId &&
      String(initialRecord?.work_order_status || "").trim() === "待处理"
    ) {
      this.pendingRecordsById.set(initialRecordId, initialRecord);
    }

    const pollingToken = this.pendingPollingToken;
    const poll = async () => {
      if (
        pollingToken !== this.pendingPollingToken ||
        this.pendingPollingInFlight
      ) {
        return;
      }

      this.pendingPollingInFlight = true;
      try {
        const pendingRows = await this.fetchPollingRows({
          submitterPhone: phone,
          workOrderStatus: "待处理",
        });
        if (pollingToken !== this.pendingPollingToken) return;

        const nextPendingRecords = new Map(
          pendingRows
            .map((record) => [String(record?.id ?? "").trim(), record])
            .filter(([recordId]) => recordId),
        );
        const previousPendingRecords = this.pendingRecordsById;
        const transitionedRecordIds = Array.from(
          previousPendingRecords.keys(),
        ).filter((recordId) => !nextPendingRecords.has(recordId));

        if (transitionedRecordIds.length > 0) {
          const targetRecordIds = new Set(transitionedRecordIds);
          const latestRows = await this.fetchPollingRows({
            submitterPhone: phone,
            targetRecordIds,
          });
          if (pollingToken !== this.pendingPollingToken) return;

          const transitionedRecords = latestRows.filter((record) =>
            targetRecordIds.has(String(record?.id ?? "").trim()),
          );
          const resolvedRecordIds = new Set(
            transitionedRecords.map((record) =>
              String(record?.id ?? "").trim(),
            ),
          );
          transitionedRecordIds
            .filter((recordId) => !resolvedRecordIds.has(recordId))
            .forEach((recordId) => {
              const previousRecord = previousPendingRecords.get(recordId);
              if (previousRecord) {
                nextPendingRecords.set(recordId, previousRecord);
              }
            });
          this.pendingRecordsById = nextPendingRecords;

          if (transitionedRecords.length > 0) {
            this.notifyPollingResults(transitionedRecords);
          }
          if (
            this.data.currentTab === "sjgd" &&
            auth.isLoggedIn() &&
            !this.data.loading
          ) {
            this.fetchRecords(true);
          }
        } else {
          this.pendingRecordsById = nextPendingRecords;
        }

        if (this.pendingRecordsById.size === 0) {
          this.stopPendingRecordsPolling();
        }
      } catch (error) {
        if (pollingToken === this.pendingPollingToken) {
          console.warn("[CKXS] 结果轮询异常:", error);
        }
      } finally {
        if (pollingToken === this.pendingPollingToken) {
          this.pendingPollingInFlight = false;
        }
      }
    };

    this.pendingPollTimer = setInterval(poll, PENDING_POLL_INTERVAL_MS);
    this.pendingPollTimeout = setTimeout(
      () => this.stopPendingRecordsPolling(),
      PENDING_POLL_TIMEOUT_MS,
    );
    poll();
  },

  async handleSubmit() {
    if (this.data.submitting || this.data.uploading) return;
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录后可提交商机工单，是否登录？",
      });
      return;
    }

    const result = this.validateForm();
    if (!result.valid) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }

    const wifiDataId = this.data.boundWorkorderTask?.wifiDataId;
    wx.showLoading({ title: "提交校验中..." });
    try {
      const pointDuplicateResult = await checkWifiPointDuplicate(wifiDataId);
      if (pointDuplicateResult.duplicate) {
        wx.showToast({
          title: getWifiPointDuplicateMessage(wifiDataId, pointDuplicateResult),
          icon: "none",
        });
        return;
      }
    } catch (error) {
      console.error("[CKXS] 提交前校验失败:", error);
      wx.showToast({ title: "提交校验失败，请稍后重试", icon: "none" });
      return;
    } finally {
      wx.hideLoading();
    }

    this.setData({ uploading: true });

    try {
      // Step 1: Upload files
      const userInfo = auth.getUserInfo() || {};
      const submitterName = userInfo.name || userInfo.nickname || "";
      const submitterPhone = userInfo.phonenumber || userInfo.phone || this.data.operatorPhone;

      let appImgsUrl = "";
      let inquiryComparisonUrl = "";

      // Upload app image
      try {
        const uploadRes = await uploadFile({
          url: "/sc_ckxs/upload/app_imgs",
          filePath: this.data.formData.app_screenshot_temp_path,
          name: "file",
        });
        if (uploadRes.statusCode === 200 || uploadRes.statusCode === 201) {
          appImgsUrl = uploadRes.data?.url || "";
        } else {
          const serverMsg = extractApiErrorMessage(uploadRes.data);
          console.error("[CKXS] APP图片上传失败, statusCode:", uploadRes.statusCode, "response:", uploadRes.data);
          throw new Error(serverMsg || `APP图片上传失败 (HTTP ${uploadRes.statusCode})`);
        }
      } catch (err) {
        console.error("[CKXS] APP图片上传异常:", err);
        throw new Error("APP图片上传失败: " + (err.message || "网络错误，请检查图片格式和大小"));
      }

      // Upload inquiry comparison file
      try {
        const uploadRes = await uploadFile({
          url: "/sc_ckxs/upload/inquiry_comparison",
          filePath: this.data.formData.compare_file_path,
          name: "file",
        });
        if (uploadRes.statusCode === 200 || uploadRes.statusCode === 201) {
          inquiryComparisonUrl = uploadRes.data?.url || "";
        } else {
          throw new Error(extractApiErrorMessage(uploadRes.data) || "问查算比单上传失败");
        }
      } catch (err) {
        throw new Error("问查算比单上传失败: " + (err.message || "网络错误"));
      }

      this.setData({ uploading: false, submitting: true });

      // Step 2: Create record
      const submitData = {
        work_order_no: generateWorkOrderNo(),
        wifi_data_id: toNumberOrUndefined(this.data.boundWorkorderTask?.wifiDataId),
        contact_phone: this.data.formData.contact_phone,
        contact_name: this.data.formData.contact_name,
        contact_address: this.data.formData.contact_address,
        unit_door_number: this.data.formData.unit_door_number,
        number_attribution: this.data.formData.number_attribution,
        package_tier: this.data.formData.package_tier,
        actual_consumption: this.data.formData.actual_consumption
          ? Number(this.data.formData.actual_consumption)
          : undefined,
        broadband_member_count: Number(this.data.formData.broadband_member_count) || 0,
        next_appointment_time: formatDateAsSubmitDateTime(this.data.formData.next_appointment_time),
        appointment_package_remark: this.data.formData.appointment_package_remark,
        app_imgs_path: appImgsUrl,
        inquiry_comparison_path: inquiryComparisonUrl,
        new_customer_intent: this.data.formData.customer_intention,
        supplementary_info: this.data.formData.supplementary_info,
        work_order_status: "待处理",
        submitter_name: submitterName,
        submitter_phone: submitterPhone,
      };

      const res = await request({
        url: "/sc_ckxs/",
        method: "POST",
        data: submitData,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        const responseData = res.data || {};
        const successMessage = String(
          responseData.message || "提交成功，处理中",
        ).trim();

        const boundWorkorderTask = this.data.boundWorkorderTask;
        updateVisitProgress(
          boundWorkorderTask?.taskId,
          boundWorkorderTask?.wifiDataId,
          "已蓄水",
        );

        wx.showToast({ title: successMessage, icon: "none" });
        this.setData({
          formData: createInitialFormData(),
          boundWorkorderTask: null,
        });
        this.startPendingRecordsPolling(submitterPhone, responseData);
      } else {
        const message = extractApiErrorMessage(res?.data);
        wx.showToast({ title: message || "提交失败", icon: "none" });
      }
    } catch (error) {
      console.error("CKXS submit failed:", error);
      const message = extractApiErrorMessage(error?.data) || error.message || "提交失败，请稍后重试";
      wx.showToast({ title: message, icon: "none" });
    } finally {
      this.setData({ submitting: false, uploading: false });
    }
  },

  // ════════════════════════════════════════════════════════
  //  TAB: 商机工单管理 (SJGD) — List & Detail
  // ════════════════════════════════════════════════════════

  // ── List: Fetch ────────────────────────────────────────

  async fetchRecords(reset = false) {
    if (this.data.loading) return;

    const pageNum = reset ? 1 : this.data.pageNum;

    this.setData({ loading: true, records: [] });

    try {
      let userInfo = auth.getUserInfo() || {};
      if (!getCurrentUserPhone(userInfo)) {
        userInfo = (await auth.fetchMe()) || userInfo;
      }
      const submitterPhone = getCurrentUserPhone(userInfo);
      if (!submitterPhone) {
        throw new Error("当前账号缺少手机号，无法加载个人工单");
      }

      const params = {
        submitter_phone: submitterPhone,
        page_num: pageNum,
        page_size: PAGE_SIZE,
      };
      if (this.data.searchKeyword) params.keyword = this.data.searchKeyword;
      if (this.data.statusFilter) params.work_order_status = this.data.statusFilter;

      const res = await request({
        url: "/sc_ckxs/",
        method: "GET",
        data: params,
      });

      if (res.statusCode === 200) {
        const body = res.data || {};
        const rawRows = Array.isArray(body.rows) ? body.rows : [];
        const ownedRows = filterRecordsCreatedByUser(rawRows, userInfo);
        const rows = ownedRows.map(enrichRecord);
        const responseContainsOtherUsers = ownedRows.length !== rawRows.length;
        const total = responseContainsOtherUsers ? rows.length : Number(body.total) || 0;
        const totalPages = Math.ceil(total / PAGE_SIZE);
        const pagesArray = Array.from({ length: totalPages }, (_, i) => i + 1);

        this.setData({
          records: rows,
          total,
          totalPages,
          pagesArray,
          pageNum,
          loading: false,
        });

        this.ensurePendingRecordsPolling();

        if (responseContainsOtherUsers) {
          console.warn("[CKXS] 后端返回了非当前用户创建的工单，已在前端拦截");
        }

        if (reset && !this.data.searchKeyword) {
          this.fetchStatusCounts();
        }
      } else {
        throw new Error(extractApiErrorMessage(res?.data) || "加载失败");
      }
    } catch (error) {
      console.error("CKXS list fetch failed:", error);
      wx.showToast({
        title: extractApiErrorMessage(error?.data) || error.message || "加载失败",
        icon: "none",
      });
      this.setData({ loading: false });
    }
  },

  async fetchStatusCounts() {
    const statuses = ["待处理", "已通过", "已完结", "已拒绝", "待管理员审批"];
    try {
      let userInfo = auth.getUserInfo() || {};
      if (!getCurrentUserPhone(userInfo)) {
        userInfo = (await auth.fetchMe()) || userInfo;
      }
      const submitterPhone = getCurrentUserPhone(userInfo);
      if (!submitterPhone) return;

      const results = await Promise.all(
        statuses.map((status) =>
          request({
            url: "/sc_ckxs/",
            method: "GET",
            data: {
              submitter_phone: submitterPhone,
              work_order_status: status,
              page_num: 1,
              page_size: 1,
            },
          }).then((res) => {
            const body = res.data || {};
            const rawRows = Array.isArray(body.rows) ? body.rows : [];
            const allRowsOwned =
              filterRecordsCreatedByUser(rawRows, userInfo).length === rawRows.length;
            return {
              status,
              total: res.statusCode === 200 && allRowsOwned ? (body.total || 0) : 0,
            };
          }).catch(() => ({ status, total: 0 }))
        )
      );
      const counts = {};
      results.forEach(({ status, total }) => { counts[status] = total; });
      this.setData({ statusCounts: counts });
    } catch (e) {
      // silently fail — counts are cosmetic
    }
  },

  // ── List: Search ───────────────────────────────────────

  onSearchInput(e) {
    this.setData({ searchKeyword: e.detail.value || "" });
  },

  onSearchConfirm() {
    this.fetchRecords(true);
  },

  onSearchClear() {
    this.setData({ searchKeyword: "" }, () => {
      this.fetchRecords(true);
    });
  },

  // ── List: Filter ───────────────────────────────────────

  onFilterPickerTap() {
    const idx = STATUS_OPTIONS.findIndex(
      (item) => item.value === this.data.statusFilter,
    );
    this.setData({
      filterPickerVisible: true,
      filterPickerIndex: idx >= 0 ? idx : 0,
    });
  },

  onFilterPickerChange(e) {
    this.setData({ filterPickerIndex: e.detail.value });
  },

  onFilterPickerConfirm() {
    const option = STATUS_OPTIONS[this.data.filterPickerIndex];
    const statusFilter = option ? option.value : "";
    this.setData(
      {
        statusFilter,
        filterPickerVisible: false,
      },
      () => {
        this.fetchRecords(true);
      },
    );
  },

  onFilterPickerCancel() {
    this.setData({ filterPickerVisible: false });
  },

  // ── List: Pull-down Refresh ────────────────────────────

  onPullDownRefresh() {
    if (this.data.currentTab === "sjgd") {
      this.fetchRecords(true).finally(() => {
        wx.stopPullDownRefresh();
      });
    } else {
      wx.stopPullDownRefresh();
    }
  },

  // ── List: Pagination ──────────────────────────────────

  goPrevPage() {
    if (this.data.pageNum <= 1) return;
    this.setData({ pageNum: this.data.pageNum - 1 }, () => {
      this.fetchRecords();
    });
  },

  goNextPage() {
    if (this.data.pageNum >= this.data.totalPages) return;
    this.setData({ pageNum: this.data.pageNum + 1 }, () => {
      this.fetchRecords();
    });
  },

  goPage(e) {
    const page = Number(e.currentTarget.dataset.page);
    if (!page || page === this.data.pageNum) return;
    this.setData({ pageNum: page }, () => {
      this.fetchRecords();
    });
  },

  // ── List: Tap Card → Detail ────────────────────────────

  onRecordTap(e) {
    const id = e.currentTarget.dataset.id;
    const record = this.data.records.find((r) => String(r.id) === String(id));
    if (!record) return;

    this.openDetail(record);
  },

  // ── Detail: Open ────────────────────────────────────────

  openDetail(record) {
    const enriched = enrichRecord(record);
    const wifiDataId = getAssociatedWifiDataId(enriched);
    const initialWifiInfo = normalizeAssociatedWifiInfo(enriched);
    this.setData({
      detailVisible: true,
      detailRecord: enriched,
      detailWifiInfo: hasAssociatedWifiInfo(initialWifiInfo) ? initialWifiInfo : null,
      detailWifiLoading: Boolean(wifiDataId),
      detailWifiError: wifiDataId ? "" : "该工单未关联WiFi数据",
      editing: false,
      detailScrollHeight: this.calcScrollHeight(),
    });

    if (wifiDataId) {
      this.loadAssociatedWifiInfo(wifiDataId);
    }

    // Pre-download images if available
    this.downloadDetailImages(enriched);
  },

  async loadAssociatedWifiInfo(wifiDataId) {
    const expectedId = String(wifiDataId || "").trim();
    if (!expectedId) return;

    try {
      const res = await request({
        url: `/sc_wifi_tasklist/point/${encodeURIComponent(expectedId)}`,
        method: "GET",
      });
      if (res.statusCode !== 200) {
        throw new Error(extractApiErrorMessage(res.data) || "关联WiFi信息加载失败");
      }

      const wifiRecord = getDataObject(res.data);
      if (!wifiRecord) {
        throw new Error("关联WiFi信息为空");
      }

      const currentId = getAssociatedWifiDataId(this.data.detailRecord || {});
      if (currentId !== expectedId) return;
      this.setData({
        detailWifiInfo: normalizeAssociatedWifiInfo(wifiRecord),
        detailWifiLoading: false,
        detailWifiError: "",
      });
    } catch (error) {
      const currentId = getAssociatedWifiDataId(this.data.detailRecord || {});
      if (currentId !== expectedId) return;
      this.setData({
        detailWifiLoading: false,
        detailWifiError: error.message || "关联WiFi信息加载失败",
      });
    }
  },

  calcScrollHeight() {
    const sys = wx.getSystemInfoSync();
    const rpxRate = sys.windowWidth / 750;
    // detail-panel max-height: 75vh, header ~90rpx, actions ~130rpx
    const panelH = sys.windowHeight * 0.75;
    const headerH = 90 * rpxRate;
    return Math.floor(panelH - headerH);
  },

  closeDetail() {
    this.setData({
      detailVisible: false,
      detailRecord: null,
      detailWifiInfo: null,
      detailWifiLoading: false,
      detailWifiError: "",
      editing: false,
    });
  },

  // Prevent tap-through on overlay
  onDetailOverlayTap() {
    // do nothing — overlay captures tap to prevent accidental close
  },

  // ── Detail: Image Download ─────────────────────────────

  async downloadDetailImages(record) {
    const downloads = [];

    // Download app image
    if (record.app_imgs_path) {
      downloads.push({
        key: "_appImgLocalPath",
        url: record.app_imgs_path,
      });
    }

    // Download inquiry comparison if it's an image
    if (record.inquiry_comparison_path && record._inquiryIsImage) {
      downloads.push({
        key: "_inquiryImageLocalPath",
        url: record.inquiry_comparison_path,
      });
    }

    for (const { key, url } of downloads) {
      try {
        const tempPath = await downloadAuthFile(url);
        this.setData({ [`detailRecord.${key}`]: tempPath });
      } catch (err) {
        console.error("Image download failed:", url, err);
      }
    }
  },

  // ── Detail: Preview Image ──────────────────────────────

  previewDetailAppImage() {
    const record = this.data.detailRecord;
    const imageUrl = record?._appImgLocalPath || record?.app_imgs_path || "";
    if (!imageUrl) return;
    wx.previewImage({ urls: [imageUrl], current: imageUrl });
  },

  // ── File Viewer ──────────────────────────────────────

  openDetailFile() {
    const record = this.data.detailRecord;
    this.setData({
      fileViewerUrl: record?.inquiry_comparison_path || "",
      fileViewerName: record?._inquiryFileName || "",
      fileViewerVisible: true,
    });
  },

  closeFileViewer() {
    this.setData({ fileViewerVisible: false });
  },

  // ── Detail: Enter Edit Mode ────────────────────────────

  enterEditMode() {
    const record = this.data.detailRecord;
    if (!record) return;

    this.setData({
      editing: true,
      editFormData: {
        contact_phone: record.contact_phone || "",
        contact_name: record.contact_name || "",
        contact_address: record.contact_address || "",
        unit_door_number: record.unit_door_number || "",
        number_attribution: record.number_attribution || "",
        package_tier: record.package_tier || "",
        actual_consumption: record.actual_consumption != null ? String(record.actual_consumption) : "",
        broadband_member_count: record.broadband_member_count != null ? String(record.broadband_member_count) : "",
        next_appointment_time: record.next_appointment_time
          ? String(record.next_appointment_time).slice(0, 10)
          : "",
        appointment_package_remark: record.appointment_package_remark || "",
        customer_intention: record.new_customer_intent || record.customer_intention || "",
        supplementary_info: record.supplementary_info || "",
      },
      editAppScreenshotTempPath: "",
      editAppScreenshotName: "",
      editCompareFilePath: "",
      editCompareFileName: "",
      editCompareFileSize: "",
      editUploading: false,
    });
  },

  cancelEdit() {
    this.setData({ editing: false });
  },

  // ── Edit: Field Changes ────────────────────────────────

  onEditInputChange(e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    this.setData({ [`editFormData.${key}`]: e.detail.value });
  },

  onEditCarrierChange(e) {
    this.setData({ "editFormData.number_attribution": e.detail.value });
  },

  onEditIntentionChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    this.setData({ "editFormData.customer_intention": values[values.length - 1] || "" });
  },

  onEditAppointmentDateChange(e) {
    this.setData({ "editFormData.next_appointment_time": e.detail.value });
  },

  // ── Edit: File Selection ───────────────────────────────

  chooseEditAppScreenshot() {
    wx.showActionSheet({
      itemList: ["拍照", "从相册选择"],
      success: (res) => {
        if (res.tapIndex === 0) {
          this.chooseEditAppImage("camera");
        } else if (res.tapIndex === 1) {
          this.chooseEditAppImage("album");
        }
      },
    });
  },

  chooseEditAppImage(sourceType) {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: [sourceType],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const tempFilePath = file?.tempFilePath || "";
        if (!tempFilePath) return;
        const fileSizeMB = (file.size || 0) / (1024 * 1024);
        if (fileSizeMB > MAX_APP_IMAGE_SIZE_MB) {
          wx.showToast({ title: `图片大小 ${fileSizeMB.toFixed(1)}MB，不能超过${MAX_APP_IMAGE_SIZE_MB}MB`, icon: "none", duration: 2500 });
          return;
        }
        this.setData({
          editAppScreenshotTempPath: tempFilePath,
          editAppScreenshotThumbPath: tempFilePath,
          editAppScreenshotName: tempFilePath.split("/").pop() || "APP关键信息图片",
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        console.error("[CKXS] 编辑-选择APP图片失败:", error);
        wx.showToast({ title: message || "选择图片失败", icon: "none", duration: 2500 });
      },
    });
  },

  previewEditAppScreenshot() {
    const imagePath = this.data.editAppScreenshotTempPath;
    if (!imagePath) return;
    wx.previewImage({ urls: [imagePath], current: imagePath });
  },

  removeEditAppScreenshot() {
    this.setData({
      editAppScreenshotTempPath: "",
      editAppScreenshotThumbPath: "",
      editAppScreenshotName: "",
    });
  },

  chooseEditCompareFile() {
    wx.showActionSheet({
      itemList: ["拍照上传图片", "从相册选择图片", "选择文件"],
      success: (res) => {
        if (res.tapIndex === 0) {
          this.chooseEditCompareImage("camera");
        } else if (res.tapIndex === 1) {
          this.chooseEditCompareImage("album");
        } else if (res.tapIndex === 2) {
          this.chooseEditCompareDocument();
        }
      },
    });
  },

  chooseEditCompareImage(sourceType) {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: [sourceType],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const filePath = file?.tempFilePath || "";
        if (!filePath) return;
        this.setData({
          editCompareFilePath: filePath,
          editCompareFileName: file.name || filePath.split("/").pop() || "问查算比单图片",
          editCompareFileSize: formatFileSize(file.size),
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: message || "选择图片失败", icon: "none" });
      },
    });
  },

  chooseEditCompareDocument() {
    if (typeof wx.chooseMessageFile !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择文件", icon: "none" });
      return;
    }

    wx.chooseMessageFile({
      count: 1,
      type: "file",
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file?.path) return;
        this.setData({
          editCompareFilePath: file.path,
          editCompareFileName: file.name || "问查算比单",
          editCompareFileSize: formatFileSize(file.size),
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择文件失败", icon: "none" });
      },
    });
  },

  removeEditCompareFile() {
    this.setData({
      editCompareFilePath: "",
      editCompareFileName: "",
      editCompareFileSize: "",
    });
  },

  // ── Edit: Save ─────────────────────────────────────────

  async handleSaveEdit() {
    if (this.data.saving || this.data.editUploading) return;
    const record = this.data.detailRecord;
    if (!record) return;

    // Basic validation
    const { editFormData } = this.data;
    if (!String(editFormData.contact_phone || "").trim()) {
      wx.showToast({ title: "请输入关键人手机号", icon: "none" });
      return;
    }
    if (!String(editFormData.contact_name || "").trim()) {
      wx.showToast({ title: "请输入关键人姓名", icon: "none" });
      return;
    }

    this.setData({ editUploading: true });

    try {
      const updateData = {
        ...(record._returned && { work_order_status: "待处理", return_reason: "" }),
        contact_phone: editFormData.contact_phone,
        contact_name: editFormData.contact_name,
        contact_address: editFormData.contact_address,
        unit_door_number: editFormData.unit_door_number,
        number_attribution: editFormData.number_attribution,
        package_tier: editFormData.package_tier,
        actual_consumption: editFormData.actual_consumption
          ? Number(editFormData.actual_consumption)
          : undefined,
        broadband_member_count: editFormData.broadband_member_count
          ? Number(editFormData.broadband_member_count)
          : undefined,
        next_appointment_time: formatDateAsSubmitDateTime(editFormData.next_appointment_time),
        appointment_package_remark: editFormData.appointment_package_remark,
        new_customer_intent: editFormData.customer_intention,
        supplementary_info: editFormData.supplementary_info,
      };

      // Upload new files if selected
      if (this.data.editAppScreenshotTempPath) {
        try {
          const uploadRes = await uploadFile({
            url: "/sc_ckxs/upload/app_imgs",
            filePath: this.data.editAppScreenshotTempPath,
            name: "file",
          });
          if (![200, 201].includes(uploadRes.statusCode) || !uploadRes.data?.url) throw new Error();
          updateData.app_imgs_path = uploadRes.data.url;
        } catch (err) {
          throw new Error("APP图片上传失败");
        }
      }

      if (this.data.editCompareFilePath) {
        try {
          const uploadRes = await uploadFile({
            url: "/sc_ckxs/upload/inquiry_comparison",
            filePath: this.data.editCompareFilePath,
            name: "file",
          });
          if (![200, 201].includes(uploadRes.statusCode) || !uploadRes.data?.url) throw new Error();
          updateData.inquiry_comparison_path = uploadRes.data.url;
        } catch (err) {
          throw new Error("问查算比单上传失败");
        }
      }

      this.setData({ editUploading: false, saving: true });

      const res = await request({
        url: `/sc_ckxs/${record.id}`,
        method: "PUT",
        data: updateData,
      });

      if (res.statusCode === 200) {
        const saved = record._returned
          ? await returnedRecord.confirmSubmitted("ckxs", record.id, res)
          : res.data;
        wx.showToast({ title: record._returned ? "已重新提交" : "修改成功", icon: "success" });
        // Refresh the detail
        const updated = enrichRecord({ ...record, ...updateData, ...(saved || {}) });
        this.setData({
          editing: false,
          detailRecord: updated,
        });
        // Refresh the list
        this.fetchRecords(true);
      } else {
        const message = extractApiErrorMessage(res?.data);
        wx.showToast({ title: message || "修改失败", icon: "none" });
      }
    } catch (error) {
      console.error("CKXS edit failed:", error);
      const message = extractApiErrorMessage(error?.data) || error.message || "修改失败";
      wx.showToast({ title: message, icon: "none" });
    } finally {
      this.setData({ saving: false, editUploading: false });
    }
  },

  // ── Detail: Delete ─────────────────────────────────────

  handleDelete() {
    const record = this.data.detailRecord;
    if (!record) return;

    wx.showModal({
      title: "确认删除",
      content: `确定要删除工单「${record.work_order_no || record.id}」吗？此操作不可恢复。`,
      confirmText: "删除",
      confirmColor: "#e34d59",
      success: async (modalRes) => {
        if (!modalRes.confirm) return;

        this.setData({ deleting: true });

        try {
          const res = await request({
            url: `/sc_ckxs/${record.id}`,
            method: "DELETE",
          });

          if (res.statusCode === 200) {
            wx.showToast({ title: "删除成功", icon: "success" });
            this.setData({
              detailVisible: false,
              detailRecord: null,
              deleting: false,
            });
            this.fetchRecords(true);
          } else {
            const message = extractApiErrorMessage(res?.data);
            wx.showToast({ title: message || "删除失败", icon: "none" });
            this.setData({ deleting: false });
          }
        } catch (error) {
          console.error("CKXS delete failed:", error);
          const message = extractApiErrorMessage(error?.data) || error.message || "删除失败";
          wx.showToast({ title: message, icon: "none" });
          this.setData({ deleting: false });
        }
      },
    });
  },

  // ── Helpers for WXML ────────────────────────────────────

  getStatusClass(status) {
    const map = {
      "待处理": "status-pending",
      "待管理员审批": "status-processing",
      "已拒绝": "status-rejected",
      "已通过": "status-done",
      "已蓄水": "status-done",
    };
    return map[status] || "status-pending";
  },

  formatTime(dateStr) {
    if (!dateStr) return "";
    // "2026-07-01T10:00:00" or "2026-07-01 10:00:00"
    return String(dateStr).replace("T", " ").slice(0, 16);
  },

  isImageFile(filePath) {
    if (!filePath) return false;
    const ext = String(filePath).split(".").pop().toLowerCase();
    const imageExts = ["jpg", "jpeg", "png", "gif", "webp", "bmp"];
    return imageExts.includes(ext);
  },

  getFileName(filePath) {
    if (!filePath) return "";
    return String(filePath).split("/").pop() || "";
  },
});
