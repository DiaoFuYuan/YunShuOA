const returnedRecord = require("../../../../utils/workOrder/returnedRecord");
const auth = require("../../../../utils/session/auth");
const themeBehavior = require("../../../../utils/ui/themeBehavior");
const phoneInput = require("./utils/phoneInput");
const { request, uploadFile, buildTrustedFileUrl } = require("../../../../utils/network/request");
const {
  buildSubmitterPayload,
  filterRecordsCreatedByUser,
  getCurrentUserPhone,
} = require("../../../../utils/workOrder/workOrderOwnership");
const {
  checkPhoneDuplicate,
} = require("../../../../utils/workOrder/phoneDuplicateCheck");
const {
  checkWifiPointDuplicate,
  getWifiPointDuplicateMessage,
} = require("../../../../utils/workOrder/wifiWorkOrderDuplicateCheck");
const { resolveChooseMediaVideo, uploadQjglPhoto, uploadQjglVideo } = require("./utils/videoMedia");

// ── Constants ──────────────────────────────────────────────
const OTHER_CARRIER_OPTIONS = ["电信", "联通", "广电"];

const CARRIER_ICONS = {
  "移动": "/static/app/carrier-mobile.svg",
  "电信": "/static/app/carrier-telecom.png",
  "联通": "/static/app/carrier-unicom.png",
  "广电": "/static/app/carrier-cbn.png",
};

const GENDER_OPTIONS = ["男", "女"];

const STATUS_OPTIONS = [
  { label: "全部", value: "" },
  { label: "待处理", value: "待处理" },
  { label: "处理中", value: "处理中" },
  { label: "已拒绝", value: "已拒绝" },
  { label: "待管理员审批", value: "待管理员审批" },
  { label: "已驳回", value: "已驳回" },
  { label: "已完结", value: "已完结" },
];

const PAGE_SIZE = 10;
const MAX_VIDEO_SIZE_MB = 500;
const BOUND_WORKORDER_TASK_STORAGE_KEY = "workorder.boundWifiData";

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
  return `SC_QJBB${ts}${suffix}`;
}

function isValidMobile(value) {
  return /^1\d{10}$/.test(String(value || "").trim());
}

function isValidIdNumber(value) {
  const id = String(value || "").trim();
  return /^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(id);
}

function extractApiErrorMessage(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  if (data.message) return data.message;
  if (data.msg) return data.msg;
  if (data.detail) return data.detail;
  return "";
}

function getStatusClass(status) {
  const map = {
    "待处理": "status-pending",
    "处理中": "status-processing",
    "待管理员审批": "status-pending",
    "已驳回": "status-rejected",
    "已拒绝": "status-rejected",
    "已完结": "status-done",
  };
  return map[status] || "status-pending";
}

function formatTimeDisplay(dateStr) {
  if (!dateStr) return "";
  return String(dateStr).replace("T", " ").slice(0, 16);
}

function getFileNameFromPath(filePath) {
  if (!filePath) return "";
  return String(filePath).split("/").pop() || "";
}

function enrichRecord(record) {
  if (!record) return record;
  const workOrderStatus = String(record.work_order_status || "").trim();
  const returnReason = String(record.return_reason ?? record.returnReason ?? "").trim();
  let photoPaths = [];
  try {
    if (record.image_paths) {
      photoPaths = typeof record.image_paths === "string"
        ? JSON.parse(record.image_paths)
        : record.image_paths;
    }
  } catch (e) {
    photoPaths = [];
  }
  return {
    ...record,
    _returned: returnedRecord.isReturned(record),
    customer_intention: record.customer_intention || record.new_customer_intent || "",
    new_customer_intent: record.new_customer_intent || record.customer_intention || "",
    _statusClass: getStatusClass(workOrderStatus),
    _returnReasonDisplay: returnReason || "暂无原因",
    _createTimeDisplay: formatTimeDisplay(record.create_time),
    _updateTimeDisplay: formatTimeDisplay(record.update_time),
    _imagePaths: Array.isArray(photoPaths) ? photoPaths : [],
    _videoFileName: getFileNameFromPath(record.video_path),
  };
}

function imageToBase64(filePath) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      encoding: "base64",
      success: (res) => resolve(res.data),
      fail: reject,
    });
  });
}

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

const resourceSubjects = [
  { name: "折扣类", children: [{ name: "套餐折扣目标库-新办宽带专享", targetId: "99114096" }] },
  { name: "终端类", children: [
    { name: "终端类目标库-30金币免预存", targetId: "99114929" },
    { name: "终端类目标库-40进攻金币", targetId: "99116823" },
  ] },
  { name: "硬件类", children: [{ name: "新版宽带融合FTTR活动", targetId: "99121117" }] },
];

function createInitialFormData() {
  return {
    local_number: "",
    remote_number: "",
    remote_attribution: "",
    customer_name: "",
    id_number: "",
    address: "",
    handling_entity: "",
    latitude: "",
    longitude: "",
    gender: "",
    ethnicity: "",
    // file temp paths (local, before upload)
    id_card_image_temp_path: "",
    id_card_image_name: "",
    video_temp_path: "",
    video_thumb_path: "",
    video_name: "",
    video_duration: 0,
    image_temp_paths: [],
    image_names: [],
    resourcePrimary: "",
    resourceSecondary: "",
    resourceTertiary: "",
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
 * 同步弃降提交后的任务触客进度，由后端更新 task_progress_detail 状态。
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
      const countMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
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
    // 弃降主记录已保存；同步失败可由后端补偿处理。
  }
}

function createEmptyEditFormData() {
  return {
    local_number: "",
    remote_number: "",
    remote_attribution: "",
    customer_name: "",
    id_number: "",
    address: "",
    handling_entity: "",
    gender: "",
    ethnicity: "",
    customer_intention: "",
    supplementary_info: "",
  };
}

// ── Page ───────────────────────────────────────────────────

module.exports = function createManagementPage(listOnly = false) {
return {
  behaviors: [themeBehavior],
  data: {
    // Tab
    listOnly,
    returnedEditor: false,
    currentTab: listOnly ? "qjgdgl" : "qjbbgl",

    // ── Form (QJBBGL) ──
    carrierOptions: OTHER_CARRIER_OPTIONS,
    carrierIcons: CARRIER_ICONS,
    genderOptions: GENDER_OPTIONS,
    resourceSubjects,
    secondarySubjects: [],
    formData: createInitialFormData(),
    boundWorkorderTask: null,
    today: formatDate(),
    operatorPhone: "",
    operatorType: "公司自有员工",
    submitting: false,
    uploading: false,
    uploadStatus: "",
    localNumberChecking: false,
    localNumberDuplicate: false,
    remoteNumberChecking: false,
    remoteNumberDuplicate: false,
    idCardRecognizing: false,
    idCardStatus: "", // '' | 'ready' | 'recognizing' | 'failed'
    genderPickerIndex: -1,
    genderPickerVisible: false,

    // ── List (QJGDGL) ──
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
    statusCounts: {},

    // ── Detail ──
    detailVisible: false,
    detailRecord: null,
    detailScrollHeight: 0,

    // ── File Viewer ──
    fileViewerVisible: false,
    fileViewerUrl: "",
    fileViewerName: "",

    // ── Edit ──
    editing: false,
    editFormData: createEmptyEditFormData(),
    saving: false,
    deleting: false,
    editGenderPickerIndex: -1,
    editGenderPickerVisible: false,
    // file handling in edit mode
    editIdCardImageTempPath: "",
    editIdCardImageName: "",
    editVideoTempPath: "",
    editVideoThumbPath: "",
    editVideoName: "",
    editVideoDuration: 0,
    editImageTempPaths: [],
    editImageNames: [],
    editUploading: false,
  },

  // ── Lifecycle ──────────────────────────────────────────

  onLoad(options = {}) {
    const userInfo = auth.getUserInfo() || {};
    const realName = userInfo.real_name || userInfo.realName || userInfo.name || "";
    this.setData({
      operatorPhone: userInfo.phonenumber || userInfo.phone || "",
      operatorType: userInfo.user_type || userInfo.userType || "公司自有员工",
      "formData.handling_entity": realName,
      boundWorkorderTask: options.editReturnedId || listOnly ? null : buildBoundWorkorderTask(options) || consumeCachedBoundWorkorderTask("qjgl"),
    });
    if (options.editReturnedId) {
      this.setData({ currentTab: "qjgdgl" });
      this.openReturnedEditor(options.editReturnedId);
    }
  },

  async openReturnedEditor(id) {
    if (this.loadingReturnedEditor || this.data.returnedEditor) return;
    this.loadingReturnedEditor = true;
    wx.showLoading({ title: "读取原工单…" });
    try {
      const record = await returnedRecord.readRecord("qjgl", id);
      if (!returnedRecord.isReturned(record)) throw new Error("工单状态已更新，请刷新查看");
      const reopened = await request({
        url: `/sc_qjgl/${encodeURIComponent(id)}/resubmit`,
        method: "POST",
      });
      const result = reopened.data?.data;
      if (reopened.statusCode !== 200 || Number(reopened.data?.code) !== 200 || !result?.record_id) {
        throw new Error(extractApiErrorMessage(reopened.data) || "重新开放工单失败");
      }
      const detailRecord = enrichRecord({
        ...record,
        id: result.record_id,
        work_order_no: result.work_order_no || record.work_order_no,
        work_order_status: result.work_order_status,
        reviewer_name: "",
        return_reason: "",
      });
      detailRecord.previousReturnReason = enrichRecord(record)._returnReasonDisplay;
      const formData = createInitialFormData();
      for (const field of ["local_number", "remote_number", "remote_attribution", "customer_name",
        "id_number", "address", "gender", "ethnicity", "supplementary_info"]) {
        formData[field] = record[field] || "";
      }
      Object.assign(formData, {
        handling_entity: record.handling_entity || this.data.formData.handling_entity,
        customer_intention: record.customer_intention || record.new_customer_intent || "",
        resourcePrimary: record.resource_primary || "",
        resourceSecondary: record.resource_secondary || "",
        resourceTertiary: record.resource_tertiary || "",
      });
      const draftKeys = ["formData", "secondarySubjects", "genderPickerIndex", "idCardStatus",
        "localNumberChecking", "remoteNumberChecking", "localNumberDuplicate", "remoteNumberDuplicate"];
      this.reportDraft = Object.fromEntries(draftKeys.map(key => [key, this.data[key]]));
      this.setData({
        returnedEditor: true, editing: true, detailVisible: true, detailScrollHeight: this.calcScrollHeight(),
        detailRecord, formData, idCardStatus: "",
        localNumberChecking: false, remoteNumberChecking: false, localNumberDuplicate: false, remoteNumberDuplicate: false,
        genderPickerIndex: Math.max(0, GENDER_OPTIONS.indexOf(formData.gender)),
        secondarySubjects: resourceSubjects.find(item => item.name === formData.resourcePrimary)?.children || [],
      });
      this.fetchRecords(true);
    } catch (error) {
      wx.showToast({ title: error.message || "读取原工单失败", icon: "none" });
    } finally {
      this.loadingReturnedEditor = false;
      wx.hideLoading();
    }
  },

  onShow() {
    this.refreshTheme();
    if (this.data.currentTab === "qjgdgl" && auth.isLoggedIn()) {
      this.fetchRecords(true);
    }
  },

  // ── Tab Switching ──────────────────────────────────────

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.currentTab) return;

    this.setData({ currentTab: tab });

    if (tab === "qjgdgl" && auth.isLoggedIn()) {
      this.fetchRecords(true);
    }
  },

  handleBack() {
    if (this.data.returnedEditor) return this.closeDetail();
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  // ════════════════════════════════════════════════════════
  //  TAB: 弃降报备管理 (QJBBGL) — Form
  // ════════════════════════════════════════════════════════

  ...phoneInput,

  onCarrierChange(e) {
    this.setData({ "formData.remote_attribution": e.detail.value });
  },

  onIntentionChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    this.setData({ "formData.customer_intention": values[values.length - 1] || "" });
  },

  // ── Gender Picker (Form) ────────────────────────────────

  onGenderPickerTap() {
    const idx = GENDER_OPTIONS.indexOf(this.data.formData.gender);
    this.setData({
      genderPickerVisible: true,
      genderPickerIndex: idx >= 0 ? idx : 0,
    });
  },

  onResourcePrimaryChange(e) {
    const primary = resourceSubjects[Number(e.detail.value)];
    const secondary = primary.children.length === 1 ? primary.children[0] : null;
    this.setData({
      "formData.resourcePrimary": primary.name,
      "formData.resourceSecondary": secondary ? secondary.name : "",
      "formData.resourceTertiary": secondary ? secondary.targetId : "",
      secondarySubjects: primary.children,
    });
  },

  onResourceSecondaryChange(e) {
    const secondary = this.data.secondarySubjects[Number(e.detail.value)];
    this.setData({
      "formData.resourceSecondary": secondary.name,
      "formData.resourceTertiary": secondary.targetId,
    });
  },

  onGenderPickerChange(e) {
    const gender = GENDER_OPTIONS[e.detail.value] || "";
    this.setData({
      genderPickerIndex: e.detail.value,
      "formData.gender": gender,
    });
  },

  onGenderPickerConfirm() {
    const gender = GENDER_OPTIONS[this.data.genderPickerIndex] || "";
    this.setData({
      "formData.gender": gender,
      genderPickerVisible: false,
    });
  },

  onGenderPickerCancel() {
    this.setData({ genderPickerVisible: false });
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
          "formData.address": address || res.name || res.address || "",
          "formData.latitude": String(res.latitude || ""),
          "formData.longitude": String(res.longitude || ""),
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "地图选点失败，请手动输入地址", icon: "none" });
      },
    });
  },

  // ── ID Card Image ──────────────────────────────────────

  chooseIdCardImage() {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const tempFilePath = file?.tempFilePath || "";
        if (!tempFilePath) return;
        const fileSize = file?.size || 0;
        if (fileSize > 10 * 1024 * 1024) {
          wx.showToast({ title: "图片不能超过10MB", icon: "none" });
          return;
        }
        this.setData({
          "formData.id_card_image_temp_path": tempFilePath,
          "formData.id_card_image_name": tempFilePath.split("/").pop() || "客户身份证",
          idCardStatus: "ready",
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择图片失败", icon: "none" });
      },
    });
  },

  // 手动触发识别
  startRecognize() {
    const filePath = this.data.formData.id_card_image_temp_path;
    if (!filePath) return;
    this.recognizeIdCard(filePath, "formData");
  },

  async recognizeIdCard(filePath, target) {
    if (this.data.idCardRecognizing) return;
    this.setData({ idCardRecognizing: true, idCardStatus: "recognizing" });

    try {
      // 图片转 Base64
      let base64 = await imageToBase64(filePath);
      base64 = base64.replace(/[\r\n\s]/g, "");

      // 通过后端代理调用（全局 AES 自动加解密）
      const resp = await request({
        url: "/sc_qjgl/idcard/recognize",
        method: "POST",
        data: { image: base64 },
      });

      console.log("[OCR] statusCode:", resp.statusCode);
      console.log("[OCR] data:", JSON.stringify(resp.data));

      if (resp.statusCode !== 200) {
        console.warn("身份证识别失败:", resp.statusCode, resp.data);
        this.setData({ idCardStatus: "failed" });
        return;
      }

      // resp.data 已由全局 AES 自动解密，格式为 { state: "OK", body: {...} }
      const payload = resp.data;
      if (payload.state !== "OK" || !payload.body) {
        console.warn("识别结果异常:", payload);
        this.setData({ idCardStatus: "failed" });
        return;
      }

      const result = payload.body;
      const updates = {};

      if (result.name) updates[`${target}.customer_name`] = result.name;
      if (result.sex) updates[`${target}.gender`] = result.sex;
      if (result.ethnicity) updates[`${target}.ethnicity`] = result.ethnicity;
      if (result.address) updates[`${target}.address`] = result.address;
      if (result.id) updates[`${target}.id_number`] = result.id;

      if (Object.keys(updates).length > 0) {
        this.setData(updates);
        this.setData({ idCardStatus: "" });
        // 同步更新性别 picker 索引
        if (result.sex && target === "formData") {
          const idx = GENDER_OPTIONS.indexOf(result.sex);
          if (idx >= 0) this.setData({ genderPickerIndex: idx });
        } else if (result.sex && target === "editFormData") {
          const idx = GENDER_OPTIONS.indexOf(result.sex);
          if (idx >= 0) this.setData({ editGenderPickerIndex: idx });
        }
        wx.showToast({ title: "识别成功，已自动填充", icon: "success" });
      } else {
        this.setData({ idCardStatus: "failed" });
      }
    } catch (error) {
      console.error("身份证识别异常:", error);
      this.setData({ idCardStatus: "failed" });
    } finally {
      this.setData({ idCardRecognizing: false });
    }
  },

  previewIdCardImage() {
    const current = this.data.formData.id_card_image_temp_path;
    if (!current) return;
    wx.previewImage({
      current,
      urls: [current],
    });
  },

  removeIdCardImage() {
    this.setData({
      "formData.id_card_image_temp_path": "",
      "formData.id_card_image_name": "",
      idCardStatus: "",
    });
  },

  // ── Video Upload (optional) ────────────────────────────

  showVideoUploadExample() {
    wx.showModal({
      title: "A/B的APP视频上传示例",
      content: `打开 A/B 的 APP → 进入本次业务页面 → 录下关键办理操作和结果。\n\n选中录好的视频即可上传，单个视频不超过 ${MAX_VIDEO_SIZE_MB}MB。`,
      showCancel: false,
      confirmText: "知道了",
    });
  },

  chooseVideo() {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择视频", icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sizeType: ["original"],
      sourceType: ["album", "camera"],
      maxDuration: 60,
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const fileSize = Number(file?.size || 0);
        if (fileSize > MAX_VIDEO_SIZE_MB * 1024 * 1024) {
          wx.showToast({ title: `视频不能超过${MAX_VIDEO_SIZE_MB}MB`, icon: "none" });
          return;
        }
        const video = resolveChooseMediaVideo(res);
        if (!video.tempFilePath) return;
        this.setData({
          "formData.video_temp_path": video.tempFilePath,
          "formData.video_thumb_path": video.thumbTempFilePath,
          "formData.video_name": video.videoName,
          "formData.video_duration": video.duration,
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择视频失败", icon: "none" });
      },
    });
  },

  previewVideo() {
    const path = this.data.formData.video_temp_path;
    if (!path) return;
    wx.previewMedia({
      sources: [{ url: path, type: "video" }],
      current: 0,
    });
  },

  removeVideo() {
    this.setData({
      "formData.video_temp_path": "",
      "formData.video_thumb_path": "",
      "formData.video_name": "",
      "formData.video_duration": 0,
    });
  },

  // ── Photos Upload (multi) ──────────────────────────────

  chooseImages() {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    const currentCount = this.data.formData.image_temp_paths.length;
    const maxCount = 9;
    const remain = maxCount - currentCount;
    if (remain <= 0) {
      wx.showToast({ title: `最多上传${maxCount}张照片`, icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: remain,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const files = res.tempFiles || [];
        const newPaths = [];
        const newNames = [];
        files.forEach((file) => {
          if (file.tempFilePath) {
            newPaths.push(file.tempFilePath);
            newNames.push(file.tempFilePath.split("/").pop() || "现场照片");
          }
        });
        if (newPaths.length === 0) return;
        this.setData({
          "formData.image_temp_paths": [...this.data.formData.image_temp_paths, ...newPaths],
          "formData.image_names": [...this.data.formData.image_names, ...newNames],
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择图片失败", icon: "none" });
      },
    });
  },

  previewImage(e) {
    const index = e.currentTarget.dataset.index;
    const urls = this.data.formData.image_temp_paths;
    if (urls.length === 0) return;
    wx.previewImage({
      current: urls[index] || urls[0],
      urls,
    });
  },

  removeImage(e) {
    const index = e.currentTarget.dataset.index;
    const paths = [...this.data.formData.image_temp_paths];
    const names = [...this.data.formData.image_names];
    if (index < 0 || index >= paths.length) return;
    paths.splice(index, 1);
    names.splice(index, 1);
    this.setData({
      "formData.image_temp_paths": paths,
      "formData.image_names": names,
    });
  },

  // ── Validation ─────────────────────────────────────────

  validateForm() {
    const { formData } = this.data;
    const requiredFields = [
      { key: "local_number", label: "本网号码" },
      { key: "remote_number", label: "异网号码" },
      { key: "remote_attribution", label: "异网归属" },
      { key: "handling_entity", label: "办理主体" },
      { key: "customer_name", label: "客户姓名" },
      { key: "id_number", label: "身份证号" },
      { key: "address", label: "住址" },
      { key: "gender", label: "性别" },
      { key: "customer_intention", label: "客户意向" },
    ];

    for (let i = 0; i < requiredFields.length; i++) {
      const item = requiredFields[i];
      if (!String(formData[item.key] || "").trim()) {
        return { valid: false, message: `请填写${item.label}` };
      }
    }

    if (!isValidMobile(formData.local_number)) {
      return { valid: false, message: "请输入正确的本网号码(11位手机号)" };
    }

    if (!isValidMobile(formData.remote_number)) {
      return { valid: false, message: "请输入正确的异网号码(11位手机号)" };
    }

    if (!isValidIdNumber(formData.id_number)) {
      return { valid: false, message: "请输入正确的18位身份证号" };
    }

    return { valid: true, message: "" };
  },

  // ── Submit ─────────────────────────────────────────────

  async handleSubmit() {
    if (this.data.submitting || this.data.uploading) return;
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录后可提交弃降报备，是否登录？",
      });
      return;
    }

    const result = this.validateForm();
    if (!result.valid) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }

    const localNumber = String(this.data.formData.local_number || "").trim();
    const remoteNumber = String(this.data.formData.remote_number || "").trim();
    if (localNumber === remoteNumber) {
      this.setData({ remoteNumberDuplicate: true });
      wx.showToast({ title: "本网号码和异网号码不能相同", icon: "none" });
      return;
    }

    if (this.data.returnedEditor) return this.handleSaveEdit();

    const wifiDataId = this.data.boundWorkorderTask?.wifiDataId;
    wx.showLoading({ title: "提交校验中..." });
    try {
      const [localResult, remoteResult, pointDuplicateResult] = await Promise.all([
        checkPhoneDuplicate(localNumber, { endpoint: "/sc_qjgl/" }),
        checkPhoneDuplicate(remoteNumber, { endpoint: "/sc_qjgl/" }),
        checkWifiPointDuplicate(wifiDataId),
      ]);
      this.setData({
        localNumberDuplicate: localResult.duplicate,
        remoteNumberDuplicate: remoteResult.duplicate,
      });
      if (localResult.duplicate || remoteResult.duplicate) {
        wx.showToast({
          title: "该号码已存在",
          icon: "none",
        });
        return;
      }
      if (pointDuplicateResult.duplicate) {
        wx.showToast({
          title: getWifiPointDuplicateMessage(wifiDataId, pointDuplicateResult),
          icon: "none",
        });
        return;
      }
    } catch (error) {
      console.error("[QJGL] 提交前校验失败:", error);
      wx.showToast({ title: "提交校验失败，请稍后重试", icon: "none" });
      return;
    } finally {
      wx.hideLoading();
    }

    this.setData({ uploading: true, uploadStatus: "准备上传…" });
    const onUploadStatus = (uploadStatus) => this.setData({ uploadStatus });

    try {
      let videoUrl = null;
      const imageUrls = [];

      if (this.data.formData.video_temp_path) {
        videoUrl = await uploadQjglVideo(this.data.formData.video_temp_path, uploadFile, onUploadStatus);
      }

      // Upload photos (multi)
      for (let i = 0; i < this.data.formData.image_temp_paths.length; i++) {
        const url = await uploadQjglPhoto(this.data.formData.image_temp_paths[i], uploadFile, onUploadStatus, i + 1);
        imageUrls.push(url);
      }

      this.setData({ uploading: false, submitting: true });

      // Create record
      const submitterUserInfo = auth.getUserInfo() || {};
      const submitData = {
        work_order_no: generateWorkOrderNo(),
        wifi_data_id: this.data.boundWorkorderTask?.wifiDataId || undefined,
        local_number: this.data.formData.local_number,
        remote_number: this.data.formData.remote_number,
        remote_attribution: this.data.formData.remote_attribution,
        handling_entity: this.data.formData.handling_entity || "",
        customer_name: this.data.formData.customer_name,
        id_number: this.data.formData.id_number,
        address: this.data.formData.address,
        gender: this.data.formData.gender,
        ethnicity: this.data.formData.ethnicity,
        ...(this.data.formData.resourcePrimary && {
          resource_primary: this.data.formData.resourcePrimary,
          resource_secondary: this.data.formData.resourceSecondary,
          resource_tertiary: this.data.formData.resourceTertiary,
        }),
        video_path: videoUrl,
        image_paths: JSON.stringify(imageUrls),
        customer_intention: this.data.formData.customer_intention,
        new_customer_intent: this.data.formData.customer_intention,
        supplementary_info: this.data.formData.supplementary_info,
        work_order_status: "待处理",
        ...buildSubmitterPayload(submitterUserInfo, this.data.operatorPhone),
      };

      const res = await request({
        url: "/sc_qjgl/",
        method: "POST",
        data: submitData,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        const boundWorkorderTask = this.data.boundWorkorderTask;
        updateVisitProgress(
          boundWorkorderTask?.taskId,
          boundWorkorderTask?.wifiDataId,
          "已弃降（待审核）",
        );

        wx.showToast({ title: "提交成功", icon: "success" });
        const userInfo = auth.getUserInfo() || {};
        const realName = userInfo.real_name || userInfo.realName || userInfo.name || "";
        const newForm = createInitialFormData();
        newForm.handling_entity = realName;
        this.phoneCheckTokens = {
          local_number: (this.phoneCheckTokens?.local_number || 0) + 1,
          remote_number: (this.phoneCheckTokens?.remote_number || 0) + 1,
        };
        this.setData({
          formData: newForm,
          secondarySubjects: [],
          boundWorkorderTask: null,
          localNumberChecking: false,
          remoteNumberChecking: false,
          localNumberDuplicate: false,
          remoteNumberDuplicate: false,
        });
      } else {
        const message = extractApiErrorMessage(res?.data);
        wx.showToast({ title: message || "提交失败", icon: "none" });
      }
    } catch (error) {
      console.error("QJGL submit failed:", error);
      const message = extractApiErrorMessage(error?.data) || error.message || "提交失败，请稍后重试";
      wx.showToast({ title: message, icon: "none" });
    } finally {
      this.setData({ submitting: false, uploading: false, uploadStatus: "" });
    }
  },

  // ════════════════════════════════════════════════════════
  //  TAB: 弃降工单管理 (QJGDGL) — List & Detail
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
        url: "/sc_qjgl/",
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

        if (responseContainsOtherUsers) {
          console.warn("[QJGL] 后端返回了非当前用户创建的工单，已在前端拦截");
        }

        if (reset && !this.data.searchKeyword) {
          this.fetchStatusCounts();
        }
      } else {
        throw new Error(extractApiErrorMessage(res?.data) || "加载失败");
      }
    } catch (error) {
      console.error("QJGL list fetch failed:", error);
      wx.showToast({
        title: extractApiErrorMessage(error?.data) || error.message || "加载失败",
        icon: "none",
      });
      this.setData({ loading: false });
    }
  },

  async fetchStatusCounts() {
    const statuses = ["待处理", "处理中", "待管理员审批", "已拒绝", "已驳回", "已完结"];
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
            url: "/sc_qjgl/",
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
      { statusFilter, filterPickerVisible: false },
      () => { this.fetchRecords(true); },
    );
  },

  onFilterPickerCancel() {
    this.setData({ filterPickerVisible: false });
  },

  // ── List: Pull-down Refresh ────────────────────────────

  onPullDownRefresh() {
    if (this.data.currentTab === "qjgdgl") {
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

  onReturnedRecordTap(e) {
    this.openReturnedEditor(e.currentTarget.dataset.id);
  },



  onRecordTap(e) {
    const id = e.currentTarget.dataset.id;
    const record = this.data.records.find((r) => String(r.id) === String(id));
    if (!record) return;
    this.openDetail(record);
  },

  // ── Detail: Open ────────────────────────────────────────

  async openDetail(record, alreadyLoaded = false) {
    const fallback = enrichRecord(record);
    this.setData({
      detailVisible: true,
      detailRecord: fallback,
      editing: false,
      detailScrollHeight: this.calcScrollHeight(),
    });
    this.downloadDetailImages(fallback);
    if (alreadyLoaded) return;

    try {
      const res = await request({
        url: `/sc_qjgl/${record.id}`,
        method: "GET",
      });
      if (res.statusCode === 200 && res.data) {
        const enriched = enrichRecord(res.data);
        this.setData({ detailRecord: enriched });
        this.downloadDetailImages(enriched);
      }
    } catch (error) {
      console.error("QJGL detail fetch failed:", error);
    }
  },

  calcScrollHeight() {
    const sys = wx.getSystemInfoSync();
    const rpxRate = sys.windowWidth / 750;
    const panelH = sys.windowHeight * 0.75;
    const headerH = 90 * rpxRate;
    return Math.floor(panelH - headerH);
  },

  closeDetail() {
    if (this.data.returnedEditor && (this.data.editUploading || this.data.saving || this.data.idCardRecognizing)) return;
    this.dismissDetail();
  },

  dismissDetail() {
    this.setData({
      ...(this.reportDraft || {}),
      returnedEditor: false,
      detailVisible: false,
      detailRecord: null,
      editing: false,
    });
    this.reportDraft = null;
  },

  onDetailOverlayTap() {
    // prevent tap-through
  },

  // ── Detail: Image Download ─────────────────────────────

  async downloadDetailImages(record) {
    const downloads = [];

    if (record.video_path) {
      downloads.push({ key: "_videoLocalPath", url: record.video_path });
    }

    if (record._imagePaths && record._imagePaths.length > 0) {
      for (let i = 0; i < record._imagePaths.length; i++) {
        downloads.push({
          key: `_imageLocalPath_${i}`,
          url: record._imagePaths[i],
        });
      }
    }

    for (const { key, url } of downloads) {
      try {
        const tempPath = await downloadAuthFile(url);
        this.setData({ [`detailRecord.${key}`]: tempPath });
      } catch (err) {
        console.error("File download failed:", url, err);
      }
    }
  },

  // ── Detail: Preview ────────────────────────────────────

  previewDetailPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const record = this.data.detailRecord;
    const photoPaths = record?._imagePaths || [];
    if (photoPaths.length === 0) return;
    const urls = photoPaths.map((_, i) => {
      const local = record[`_imageLocalPath_${i}`];
      return local || photoPaths[i];
    });
    wx.previewImage({
      current: urls[index] || urls[0],
      urls,
    });
  },

  previewDetailImage(e) {
    this.previewDetailPhoto(e);
  },

  // ── File Viewer ──────────────────────────────────────

  closeFileViewer() {
    this.setData({ fileViewerVisible: false });
  },

  // ── Detail: Enter Edit Mode ────────────────────────────

  enterEditMode() {
    const record = this.data.detailRecord;
    if (!record) return;
    if (record._returned) {
      this.closeDetail();
      this.openReturnedEditor(record.id);
      return;
    }

    this.setData({
      editing: true,
      editFormData: {
        local_number: record.local_number || "",
        remote_number: record.remote_number || "",
        remote_attribution: record.remote_attribution || "",
        customer_name: record.customer_name || "",
        id_number: record.id_number || "",
        address: record.address || "",
        handling_entity: record.handling_entity || "",
        gender: record.gender || "",
        ethnicity: record.ethnicity || "",
        customer_intention: record.customer_intention || "",
        supplementary_info: record.supplementary_info || "",
      },
      editIdCardImageTempPath: "",
      editIdCardImageName: "",
      editVideoTempPath: "",
      editVideoThumbPath: "",
      editVideoName: "",
      editVideoDuration: 0,
      editImageTempPaths: [],
      editImageNames: [],
      editUploading: false,
      editGenderPickerIndex: GENDER_OPTIONS.indexOf(record.gender || ""),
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
    this.setData({ "editFormData.remote_attribution": e.detail.value });
  },

  onEditIntentionChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    this.setData({ "editFormData.customer_intention": values[values.length - 1] || "" });
  },

  // ── Edit: Gender Picker ────────────────────────────────

  onEditGenderPickerTap() {
    const idx = GENDER_OPTIONS.indexOf(this.data.editFormData.gender);
    this.setData({
      editGenderPickerVisible: true,
      editGenderPickerIndex: idx >= 0 ? idx : 0,
    });
  },

  onEditGenderPickerChange(e) {
    const gender = GENDER_OPTIONS[e.detail.value] || "";
    this.setData({
      editGenderPickerIndex: e.detail.value,
      "editFormData.gender": gender,
    });
  },

  onEditGenderPickerConfirm() {
    const gender = GENDER_OPTIONS[this.data.editGenderPickerIndex] || "";
    this.setData({
      "editFormData.gender": gender,
      editGenderPickerVisible: false,
    });
  },

  onEditGenderPickerCancel() {
    this.setData({ editGenderPickerVisible: false });
  },

  // ── Edit: File Selection ───────────────────────────────

  chooseEditIdCardImage() {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const tempFilePath = file?.tempFilePath || "";
        if (!tempFilePath) return;
        const fileSize = file?.size || 0;
        if (fileSize > 10 * 1024 * 1024) {
          wx.showToast({ title: "图片不能超过10MB", icon: "none" });
          return;
        }
        this.setData({
          editIdCardImageTempPath: tempFilePath,
          editIdCardImageName: tempFilePath.split("/").pop() || "客户身份证",
        });
        // 自动识别身份证
        this.recognizeIdCard(tempFilePath, "editFormData");
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择图片失败", icon: "none" });
      },
    });
  },

  previewEditIdCardImage() {
    const current = this.data.editIdCardImageTempPath;
    if (!current) return;
    wx.previewImage({ current, urls: [current] });
  },

  removeEditIdCardImage() {
    this.setData({
      editIdCardImageTempPath: "",
      editIdCardImageName: "",
    });
  },

  chooseEditVideo() {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择视频", icon: "none" });
      return;
    }
    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sizeType: ["original"],
      sourceType: ["album", "camera"],
      maxDuration: 60,
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        const fileSize = Number(file?.size || 0);
        if (fileSize > MAX_VIDEO_SIZE_MB * 1024 * 1024) {
          wx.showToast({ title: `视频不能超过${MAX_VIDEO_SIZE_MB}MB`, icon: "none" });
          return;
        }
        const video = resolveChooseMediaVideo(res);
        if (!video.tempFilePath) return;
        this.setData({
          editVideoTempPath: video.tempFilePath,
          editVideoThumbPath: video.thumbTempFilePath,
          editVideoName: video.videoName,
          editVideoDuration: video.duration,
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择视频失败", icon: "none" });
      },
    });
  },

  previewEditVideo() {
    if (!this.data.editVideoTempPath) return;
    wx.previewMedia({
      sources: [{ url: this.data.editVideoTempPath, type: "video" }],
      current: 0,
    });
  },

  removeEditVideo() {
    this.setData({
      editVideoTempPath: "",
      editVideoThumbPath: "",
      editVideoName: "",
      editVideoDuration: 0,
    });
  },

  chooseEditImages() {
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }
    const currentCount = this.data.editImageTempPaths.length;
    const maxCount = 9;
    const remain = maxCount - currentCount;
    if (remain <= 0) {
      wx.showToast({ title: `最多上传${maxCount}张照片`, icon: "none" });
      return;
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const files = res.tempFiles || [];
        const newPaths = [];
        const newNames = [];
        files.forEach((file) => {
          if (file.tempFilePath) {
            newPaths.push(file.tempFilePath);
            newNames.push(file.tempFilePath.split("/").pop() || "现场照片");
          }
        });
        if (newPaths.length === 0) return;
        this.setData({
          editImageTempPaths: [...this.data.editImageTempPaths, ...newPaths],
          editImageNames: [...this.data.editImageNames, ...newNames],
        });
      },
      fail: (error) => {
        const message = String(error?.errMsg || "");
        if (message.includes("cancel")) return;
        wx.showToast({ title: "选择图片失败", icon: "none" });
      },
    });
  },

  previewEditPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const urls = this.data.editImageTempPaths;
    if (urls.length === 0) return;
    wx.previewImage({ current: urls[index] || urls[0], urls });
  },

  previewEditImage(e) {
    this.previewEditPhoto(e);
  },

  removeEditPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const paths = [...this.data.editImageTempPaths];
    const names = [...this.data.editImageNames];
    if (index < 0 || index >= paths.length) return;
    paths.splice(index, 1);
    names.splice(index, 1);
    this.setData({
      editImageTempPaths: paths,
      editImageNames: names,
    });
  },

  removeEditImage(e) {
    this.removeEditPhoto(e);
  },

  // ── Edit: Save ─────────────────────────────────────────

  async handleSaveEdit() {
    if (this.data.saving || this.data.editUploading) return;
    const record = this.data.detailRecord;
    if (!record) return;

    const editFormData = this.data.returnedEditor ? this.data.formData : this.data.editFormData;
    if (!String(editFormData.local_number || "").trim()) {
      wx.showToast({ title: "请输入本网号码", icon: "none" });
      return;
    }
    if (!String(editFormData.customer_name || "").trim()) {
      wx.showToast({ title: "请输入客户姓名", icon: "none" });
      return;
    }

    this.setData({ editUploading: true, uploadStatus: "准备上传…" });
    const onUploadStatus = (uploadStatus) => this.setData({ uploadStatus });

    try {
      const updateData = {
        ...(this.data.returnedEditor && {
          resource_primary: editFormData.resourcePrimary,
          resource_secondary: editFormData.resourceSecondary,
          resource_tertiary: editFormData.resourceTertiary }),
        local_number: editFormData.local_number,
        remote_number: editFormData.remote_number,
        remote_attribution: editFormData.remote_attribution,
        handling_entity: editFormData.handling_entity || "",
        customer_name: editFormData.customer_name,
        id_number: editFormData.id_number,
        address: editFormData.address,
        gender: editFormData.gender,
        ethnicity: editFormData.ethnicity,
        customer_intention: editFormData.customer_intention,
        new_customer_intent: editFormData.customer_intention,
        supplementary_info: editFormData.supplementary_info,
      };

      if (record.wifi_data_id || record.wifiDataId) {
        updateData.wifi_data_id = record.wifi_data_id || record.wifiDataId;
      }

      const newVideo = this.data.returnedEditor ? editFormData.video_temp_path : this.data.editVideoTempPath;
      if (newVideo) {
        updateData.video_path = await uploadQjglVideo(newVideo, uploadFile, onUploadStatus);
      }

      // Upload new photos if selected (replaces all)
      if (!this.data.returnedEditor && this.data.editImageTempPaths.length > 0) {
        const newImageUrls = [];
        for (let i = 0; i < this.data.editImageTempPaths.length; i++) {
          const url = await uploadQjglPhoto(this.data.editImageTempPaths[i], uploadFile, onUploadStatus, i + 1);
          newImageUrls.push(url);
        }
        if (newImageUrls.length > 0) {
          updateData.image_paths = JSON.stringify(newImageUrls);
        }
      }

      this.setData({ editUploading: false, saving: true });

      const res = await request({
        url: `/sc_qjgl/${record.id}`,
        method: "PUT",
        data: updateData,
      });

      if (res.statusCode === 200) {
        const saved = res.data?.data ?? res.data;
        wx.showToast({ title: this.data.returnedEditor ? "已重新提交" : "修改成功", icon: "success" });
        if (this.data.returnedEditor) {
          this.dismissDetail();
          this.fetchRecords(true);
          return;
        }
        const updated = enrichRecord({ ...record, ...updateData, ...(saved || {}) });
        this.setData({
          editing: false,
          detailRecord: updated,
        });
        this.fetchRecords(true);
      } else {
        const message = extractApiErrorMessage(res?.data);
        wx.showToast({ title: message || "修改失败", icon: "none" });
      }
    } catch (error) {
      console.error("QJGL edit failed:", error);
      const message = extractApiErrorMessage(error?.data) || error.message || "修改失败";
      wx.showToast({ title: message, icon: "none" });
    } finally {
      this.setData({ saving: false, editUploading: false, uploadStatus: "" });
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
            url: `/sc_qjgl/${record.id}`,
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
          console.error("QJGL delete failed:", error);
          const message = extractApiErrorMessage(error?.data) || error.message || "删除失败";
          wx.showToast({ title: message, icon: "none" });
          this.setData({ deleting: false });
        }
      },
    });
  },
};
};
