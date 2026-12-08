const themeBehavior = require("../../../../../utils/ui/themeBehavior");
const { request } = require("../../../../../utils/network/request");
const auth = require("../../../../../utils/session/auth");
const { formatTime } = require("../../../../../utils/format/dateTime");
const { reverseGeocodePlaceName } = require("../../../../../utils/map/mapServices");

const RESOLUTION_PHOTO_CANVAS_ID = "resolutionPhotoCanvas";

const buildPhotoCheckinExportSize = ({ width, height, maxEdge = 1280 } = {}) => {
  const sourceWidth = Number(width);
  const sourceHeight = Number(height);
  const normalizedMaxEdge = Number(maxEdge) > 0 ? Number(maxEdge) : 1280;
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return { width: normalizedMaxEdge, height: normalizedMaxEdge };
  }
  const longestEdge = Math.max(sourceWidth, sourceHeight);
  const scale = longestEdge > normalizedMaxEdge ? normalizedMaxEdge / longestEdge : 1;
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
};

const normalizeDateString = (value) => {
  if (!value) return "";
  const str = String(value).trim().replace(/\//g, "-");
  const byT = str.includes("T") ? str.split("T")[0] : str;
  const bySpace = byT.includes(" ") ? byT.split(" ")[0] : byT;
  return bySpace.length > 10 ? bySpace.slice(0, 10) : bySpace;
};

const normalizeDateTimeString = (value) => {
  if (!value) return "";
  const str = String(value).trim().replace(/\//g, "-");
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(str)) {
    return str.replace(" ", "T");
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return `${str}T00:00:00`;
  return str;
};

const normalizeDateTimeMinuteString = (value) => {
  if (!value) return "";
  const str = String(value).trim().replace(/\//g, "-").replace("T", " ");
  const match = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/.exec(str);
  if (match) return `${match[1]} ${match[2]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return `${str} 00:00`;
  return str;
};

const toApiDateTimeString = (value) => {
  const minuteValue = normalizeDateTimeMinuteString(value);
  if (!minuteValue) return "";
  return normalizeDateTimeString(`${minuteValue}:00`);
};

const formatApiErrorDetail = (detail) => {
  if (!detail) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const first = detail[0] || {};
    return first.msg || "";
  }
  if (typeof detail === "object") return detail.msg || "";
  return "";
};

const getUserDisplayName = (userInfo) =>
  userInfo?.real_name ||
  userInfo?.realName ||
  userInfo?.user_name ||
  userInfo?.userName ||
  userInfo?.nick_name ||
  userInfo?.nickName ||
  userInfo?.nickname ||
  userInfo?.name ||
  userInfo?.phonenumber ||
  userInfo?.phone ||
  userInfo?.phoneNumber ||
  "";

const getUserContact = (userInfo) =>
  userInfo?.phonenumber ||
  userInfo?.phone ||
  userInfo?.phoneNumber ||
  userInfo?.mobile ||
  "";

const normalizeUserText = (value) => String(value || "").trim();

const splitStaffNames = (value) => {
  const raw = normalizeUserText(value);
  if (!raw) return [];
  return raw
    .split(/[\s,，、;；]+/)
    .map((name) => name.trim())
    .filter(Boolean);
};

const mergeStaffNames = (current, additions) => {
  const base = splitStaffNames(current);
  const extra = Array.isArray(additions)
    ? additions.reduce((acc, name) => acc.concat(splitStaffNames(name)), [])
    : [];
  const seen = new Set();
  const merged = [];
  [...base, ...extra].forEach((name) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    merged.push(name);
  });
  return merged.join(" ");
};

const getAssistStaffText = (receiverName) =>
  splitStaffNames(receiverName).slice(1).join(" ");

const getUserIdentifiers = (userInfo) => {
  const candidates = [
    userInfo?.real_name,
    userInfo?.realName,
    userInfo?.user_name,
    userInfo?.userName,
    userInfo?.nick_name,
    userInfo?.nickName,
    userInfo?.nickname,
    userInfo?.name,
    userInfo?.phonenumber,
    userInfo?.phone,
    userInfo?.phoneNumber,
  ];
  const seen = new Set();
  const result = [];
  candidates.forEach((value) => {
    const normalized = normalizeUserText(value);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    result.push(normalized);
  });
  return result;
};

const isSameUser = (a, b) => {
  const left = normalizeUserText(a);
  const right = normalizeUserText(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
};

const getHazardAssessmentClass = (value) => {
  const assessment = String(value || "").trim();
  if (/高风险|重大|特大|极高/.test(assessment)) return "assessment-value--high";
  if (/中风险|一般风险/.test(assessment)) return "assessment-value--medium";
  if (/低风险|较低/.test(assessment)) return "assessment-value--low";
  if (/暂无风险|无风险/.test(assessment)) return "assessment-value--none";
  return "assessment-value--unknown";
};

const normalizeYhzzDetail = (item = {}) => {
  const createdDate = normalizeDateString(item.created_at);
  const receiveDateTime = normalizeDateTimeMinuteString(item.updated_at);
  const resolutionDateTime = normalizeDateTimeMinuteString(item.resolution_time);
  const hasReceiver = Boolean(String(item.hazard_receiver || "").trim());
  const isResolved = Number(item.is_resolved) === 1 ? 1 : 0;

  return {
    ...item,
    record_date: createdDate || normalizeDateString(item.updated_at),
    receive_time: receiveDateTime,
    support_time: resolutionDateTime,
    support_staff_name: item.hazard_receiver || "",
    resolution_progress: item.proposed_solution || item.resolution_method || "",
    hazard_assessment_class: getHazardAssessmentClass(item.hazard_assessment),
    is_order_received: hasReceiver ? 1 : 0,
    admin_confirmed: isResolved,
    is_timeout: 0,
  };
};

const buildOrderProgressSteps = ({ isReceived, isResolved, isReadOnly }) => {
  let activeIndex = 0;
  if (isResolved) activeIndex = 2;
  else if (isReceived) activeIndex = 1;

  let resolutionText = "待整治";
  if (isResolved) resolutionText = "已解决";
  else if (isReceived) resolutionText = "整治中";
  const stepTexts = [
    isReceived ? "已接单" : "未接单",
    resolutionText,
    isResolved ? "已闭环" : "未闭环",
  ];

  return stepTexts.map((text, index) => {
    let state = "todo";
    if (index < activeIndex) state = "done";
    else if (index === activeIndex) state = "active";
    return {
      key: ["received", "resolved", "closed"][index],
      text,
      state,
      lineState: state,
      clickable: index === 1 && !isReadOnly && isReceived && !isResolved,
    };
  });
};

Page({
  behaviors: [themeBehavior],

  data: {
    id: "",
    detail: {},
    isPendingOrder: false,
    isReceivedOrder: false,
    isOrderOwner: false,
    isReadOnly: false,
    isAddingStaff: false,
    tempStaffNames: ["", "", ""],
    assistStaffText: "",
    hasAssistStaff: false,
    editForm: {
      is_order_received: 0,
      is_resolved: 0,
      resolution_progress: "",
      support_staff_name: "",
      support_staff_contact: "",
      support_time: "",
      resolution_method: "",
    },
    orderProgressSteps: [],
    resolveOptions: ["否", "是"],
    resolveIndex: 0,
    supportTimePickerVisible: false,
    supportTimePickerValue: "",
    resolutionPhotoTempPath: "",
    resolutionPhotoTime: "",
    resolutionPhotoLocationText: "",
    resolutionPhotoLatitude: "",
    resolutionPhotoLongitude: "",
    resolutionPhotoLoading: false,
    resolutionPhotoCameraVisible: false,
    resolutionPhotoCameraPosition: "back",
    resolutionPhotoWatermarkLines: [],
    resolutionPhotoCanvasWidth: 1,
    resolutionPhotoCanvasHeight: 1,
    submitting: false,
    isLoaded: false,
  },

  onLoad(options) {
    const id = options?.id || "";
    this.setData({ id });

    const eventChannel = this.getOpenerEventChannel?.();
    if (eventChannel && eventChannel.on) {
      eventChannel.on("yhzzStoreItem", (data) => {
        if (data?.item) this.initFromItem(data.item);
      });
    }

    if (id) this.fetchDetail(id);
  },

  onHide() {
    this.stopResolutionPhotoWatermarkClock();
  },

  onUnload() {
    this.stopResolutionPhotoWatermarkClock();
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.navigateTo({ url: "/pages/app/yw/YHZZ/YHZZ_store/index" });
  },

  initFromItem(rawItem) {
    if (!rawItem) return;
    const item = normalizeYhzzDetail(rawItem);
    const isReceived = Number(item.is_order_received) === 1;
    const isResolved = Number(item.is_resolved) === 1;
    const isPendingOrder = !isReceived && !isResolved;
    const isReceivedOrder = isReceived && !isResolved;
    const userInfo = auth.getUserInfo?.() || {};
    const userIdentifiers = getUserIdentifiers(userInfo);
    const isOrderOwner =
      isReceivedOrder &&
      userIdentifiers.some((identifier) => isSameUser(item.hazard_receiver || "", identifier));
    const isReadOnly = isResolved || (isReceivedOrder && !isOrderOwner);
    const loginName = getUserDisplayName(userInfo) || userIdentifiers[0] || "";
    const supportName = item.hazard_receiver || (isPendingOrder ? loginName : "");
    const supportContact =
      item.hazard_receiver_contact || (isPendingOrder ? getUserContact(userInfo) : "");
    const assistStaffText = getAssistStaffText(supportName);
    const defaultReceiveTime = normalizeDateTimeMinuteString(formatTime(new Date()));
    const supportTime = isPendingOrder ? defaultReceiveTime : item.support_time || "";

    this.setData({
      detail: item,
      isPendingOrder,
      isReceivedOrder,
      isOrderOwner,
      isReadOnly,
      assistStaffText,
      hasAssistStaff: Boolean(assistStaffText),
      editForm: {
        is_order_received: isReceived ? 1 : 0,
        is_resolved: isResolved ? 1 : 0,
        resolution_progress: item.proposed_solution || "",
        support_staff_name: supportName,
        support_staff_contact: supportContact,
        support_time: supportTime,
        resolution_method: item.resolution_method || "",
      },
      resolveIndex: isResolved ? 1 : 0,
      supportTimePickerVisible: false,
      supportTimePickerValue: supportTime,
      resolutionPhotoTempPath: "",
      resolutionPhotoTime: "",
      resolutionPhotoLocationText: "",
      resolutionPhotoLatitude: "",
      resolutionPhotoLongitude: "",
      resolutionPhotoLoading: false,
      resolutionPhotoCameraVisible: false,
      resolutionPhotoWatermarkLines: [],
      orderProgressSteps: buildOrderProgressSteps({
        isReceived,
        isResolved,
        isReadOnly,
      }),
    });
  },

  updateOrderProgressSteps(partial = {}) {
    const detail = partial.detail || this.data.detail || {};
    const editForm = partial.editForm || this.data.editForm || {};
    const isReceived = Boolean(editForm.support_staff_name || detail.hazard_receiver);
    const resolvedValue =
      editForm.is_resolved !== undefined ? editForm.is_resolved : detail.is_resolved;
    const isResolved = Number(resolvedValue) === 1;

    this.setData({
      orderProgressSteps: buildOrderProgressSteps({
        isReceived,
        isResolved,
        isReadOnly: this.data.isReadOnly,
      }),
    });
  },

  async fetchDetail(id) {
    try {
      const res = await request({
        url: `/yw_yhzz/${id}`,
        method: "GET",
      });

      let detail = res?.statusCode === 200 ? res.data : null;
      if (!detail) {
        const listRes = await request({
          url: "/yw_yhzz/",
          method: "GET",
          data: { skip: 0, limit: 100 },
        });
        const list = listRes.data?.items || listRes.data || [];
        detail = Array.isArray(list)
          ? list.find((item) => String(item?.id) === String(id))
          : null;
      }

      if (!detail) throw new Error("未找到数据");
      this.initFromItem(detail);
      this.setData({ isLoaded: true });
    } catch (err) {
      console.error("[YHZZ_detail] 获取详情失败:", err);
      if (!this.data.isLoaded && !Object.keys(this.data.detail || {}).length) {
        wx.showToast({ title: "数据加载失败", icon: "none" });
      }
    }
  },

  onOrderProgressStepTap(e) {
    const key = e.currentTarget.dataset.key;
    if (key !== "resolved" || this.data.isReadOnly) return;
    if (!this.data.isReceivedOrder) return;
    const nextResolved = Number(this.data.editForm.is_resolved) === 1 ? 0 : 1;
    this.setData({ "editForm.is_resolved": nextResolved });
    this.updateOrderProgressSteps({
      editForm: { ...this.data.editForm, is_resolved: nextResolved },
    });
  },

  onProgressInput(e) {
    if (this.data.isReadOnly) return;
    this.setData({ "editForm.resolution_progress": e.detail.value });
  },

  onResolutionMethodInput(e) {
    if (this.data.isReadOnly) return;
    this.setData({ "editForm.resolution_method": e.detail.value });
  },

  onSupportNameInput(e) {
    if (this.data.isReadOnly) return;
    if (this.data.isReceivedOrder && this.data.editForm.support_staff_name) return;
    const value = e.detail.value;
    const assistStaffText = getAssistStaffText(value);
    this.setData({
      "editForm.support_staff_name": value,
      assistStaffText,
      hasAssistStaff: Boolean(assistStaffText),
    });
  },

  onSupportContactInput(e) {
    if (this.data.isReadOnly) return;
    if (this.data.isReceivedOrder && this.data.editForm.support_staff_contact) return;
    this.setData({ "editForm.support_staff_contact": e.detail.value });
  },

  toggleAddStaffMode() {
    if (this.data.isReadOnly) return;
    this.setData({
      isAddingStaff: !this.data.isAddingStaff,
      tempStaffNames: ["", "", ""],
    });
  },

  onTempStaffInput(e) {
    const index = Number(e.currentTarget.dataset.index);
    const tempStaffNames = Array.isArray(this.data.tempStaffNames)
      ? [...this.data.tempStaffNames]
      : ["", "", ""];
    tempStaffNames[index] = e.detail.value;
    this.setData({ tempStaffNames });
  },

  confirmAddStaff() {
    const names = (this.data.tempStaffNames || []).filter((name) =>
      String(name || "").trim(),
    );
    const final = mergeStaffNames(this.data.editForm.support_staff_name || "", names);
    const assistStaffText = getAssistStaffText(final);
    this.setData({
      "editForm.support_staff_name": final,
      assistStaffText,
      hasAssistStaff: Boolean(assistStaffText),
      isAddingStaff: false,
      tempStaffNames: ["", "", ""],
    });
  },

  onSupportTimePickerOpen() {
    if (this.data.isReadOnly) return;
    const value =
      this.data.editForm.support_time ||
      normalizeDateTimeMinuteString(formatTime(new Date()));
    this.setData({
      supportTimePickerVisible: true,
      supportTimePickerValue: value,
    });
  },

  onSupportTimeConfirm(e) {
    const value = normalizeDateTimeMinuteString(e.detail.value);
    this.setData({
      "editForm.support_time": value,
      supportTimePickerValue: value,
      supportTimePickerVisible: false,
    });
  },

  onSupportTimeCancel() {
    this.setData({ supportTimePickerVisible: false });
  },

  async promptResolutionLocationSetting() {
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: "需要位置权限",
        content: "请开启位置信息权限，用于生成现场照片地点和经纬度水印",
        confirmText: "去开启",
        cancelText: "取消",
        success: (res) => resolve(Boolean(res?.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return false;

    return new Promise((resolve) => {
      wx.openSetting({
        success: (res) => resolve(Boolean(res?.authSetting?.["scope.userLocation"])),
        fail: () => resolve(false),
      });
    });
  },

  async ensureResolutionLocationPermission() {
    const hasAuth = await new Promise((resolve) => {
      wx.getSetting({
        success: (res) => resolve(res?.authSetting?.["scope.userLocation"]),
        fail: () => resolve(undefined),
      });
    });
    if (hasAuth === true) return true;
    if (hasAuth === false) return this.promptResolutionLocationSetting();

    const authorized = await new Promise((resolve) => {
      wx.authorize({
        scope: "scope.userLocation",
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    });
    return authorized || this.promptResolutionLocationSetting();
  },

  handleResolutionPhotoTap() {
    if (this.data.isReadOnly || this.data.resolutionPhotoLoading) return;
    if (typeof wx.requirePrivacyAuthorize === "function") {
      wx.requirePrivacyAuthorize({
        success: () => this.captureResolutionPhotoWithLocation(),
        fail: () => {
          wx.showToast({ title: "请先同意隐私协议后再拍照", icon: "none" });
        },
      });
      return;
    }
    this.captureResolutionPhotoWithLocation();
  },

  async ensureResolutionCameraPermission() {
    const hasAuth = await new Promise((resolve) => {
      wx.getSetting({
        success: (res) => resolve(res?.authSetting?.["scope.camera"]),
        fail: () => resolve(undefined),
      });
    });
    if (hasAuth === true) return true;
    if (hasAuth === false) {
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: "需要相机权限",
          content: "请开启相机权限后拍摄隐患解决现场照片",
          confirmText: "去开启",
          cancelText: "取消",
          success: (res) => resolve(Boolean(res?.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return false;
      return new Promise((resolve) => {
        wx.openSetting({
          success: (res) => resolve(Boolean(res?.authSetting?.["scope.camera"])),
          fail: () => resolve(false),
        });
      });
    }

    return new Promise((resolve) => {
      wx.authorize({
        scope: "scope.camera",
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    });
  },

  async captureResolutionPhotoWithLocation() {
    if (this.data.isReadOnly || this.data.resolutionPhotoLoading) return;
    this.setData({ resolutionPhotoLoading: true });
    try {
      const locationAuthorized = await this.ensureResolutionLocationPermission();
      if (!locationAuthorized) return;

      const location = await new Promise((resolve, reject) => {
        wx.getLocation({
          type: "gcj02",
          isHighAccuracy: true,
          highAccuracyExpireTime: 4000,
          success: resolve,
          fail: reject,
        });
      });
      const latitude = Number(location.latitude).toFixed(6);
      const longitude = Number(location.longitude).toFixed(6);
      let locationText = `${latitude},${longitude}`;
      try {
        const result = await reverseGeocodePlaceName(location, {
          radius: 1000,
          pageSize: 1,
        });
        locationText = result.placeName || locationText;
      } catch (error) {
        console.warn("[YHZZ_detail] 现场照片地点解析失败:", error);
      }

      this.setData({
        resolutionPhotoLocationText: locationText,
        resolutionPhotoLatitude: latitude,
        resolutionPhotoLongitude: longitude,
      });

      const cameraAuthorized = await this.ensureResolutionCameraPermission();
      if (!cameraAuthorized) {
        wx.showToast({ title: "请授权相机权限后重试", icon: "none" });
        return;
      }

      this.setData(
        {
          resolutionPhotoCameraVisible: true,
          resolutionPhotoCameraPosition: "back",
        },
        () => {
          this.refreshResolutionPhotoWatermarkLines();
          this.startResolutionPhotoWatermarkClock();
        },
      );
    } catch (error) {
      const message = String(error?.errMsg || error?.message || "");
      if (message.includes("cancel")) return;
      console.error("[YHZZ_detail] 现场拍照失败:", error);
      wx.showToast({
        title: message.includes("location") ? "定位失败，请检查位置权限" : "无法调用相机，请检查权限",
        icon: "none",
      });
    } finally {
      this.setData({ resolutionPhotoLoading: false });
    }
  },

  getResolutionPhotoWatermarkLines(photoTimeText) {
    const userInfo = auth.getUserInfo?.() || {};
    const userName = getUserDisplayName(userInfo) || "未知";
    const userPhone = getUserContact(userInfo) || "未知";
    return [
      `账号姓名：${userName}`,
      `账号手机号：${userPhone}`,
      `拍照时间：${photoTimeText}`,
      `地点：${this.data.resolutionPhotoLocationText || "未知"}`,
      `纬度：${this.data.resolutionPhotoLatitude || "未知"}`,
      `经度：${this.data.resolutionPhotoLongitude || "未知"}`,
    ];
  },

  refreshResolutionPhotoWatermarkLines() {
    const photoTimeText = normalizeDateTimeString(formatTime(new Date())).replace("T", " ");
    this.setData({
      resolutionPhotoWatermarkLines: this.getResolutionPhotoWatermarkLines(photoTimeText),
    });
  },

  startResolutionPhotoWatermarkClock() {
    this.stopResolutionPhotoWatermarkClock();
    this.resolutionPhotoWatermarkTimer = setInterval(() => {
      if (this.data.resolutionPhotoCameraVisible) {
        this.refreshResolutionPhotoWatermarkLines();
      }
    }, 1000);
  },

  stopResolutionPhotoWatermarkClock() {
    if (!this.resolutionPhotoWatermarkTimer) return;
    clearInterval(this.resolutionPhotoWatermarkTimer);
    this.resolutionPhotoWatermarkTimer = null;
  },

  closeResolutionPhotoCamera() {
    this.stopResolutionPhotoWatermarkClock();
    this.setData({
      resolutionPhotoCameraVisible: false,
      resolutionPhotoLoading: false,
    });
  },

  async handleResolutionPhotoCapture() {
    if (this.data.isReadOnly || this.data.resolutionPhotoLoading) return;
    this.setData({ resolutionPhotoLoading: true });
    try {
      const cameraContext = wx.createCameraContext();
      const takeResult = await new Promise((resolve, reject) => {
        cameraContext.takePhoto({
          quality: "normal",
          success: resolve,
          fail: reject,
        });
      });
      const photoPath = takeResult?.tempImagePath || "";
      if (!photoPath) return;
      const photoTimeText = normalizeDateTimeString(formatTime(new Date())).replace("T", " ");
      const watermarkedPath = await this.createResolutionPhotoWatermarkImage({
        photoPath,
        photoTimeText,
      });
      const finalPhotoPath = watermarkedPath || photoPath;
      this.stopResolutionPhotoWatermarkClock();
      this.setData(
        {
          resolutionPhotoTempPath: finalPhotoPath,
          resolutionPhotoTime: photoTimeText,
          resolutionPhotoCameraVisible: false,
        },
        () => {
          wx.previewImage({ current: finalPhotoPath, urls: [finalPhotoPath] });
        },
      );
    } catch (error) {
      console.error("[YHZZ_detail] 内嵌相机拍照失败:", error);
      wx.showToast({ title: "拍照失败，请检查相机权限", icon: "none" });
    } finally {
      this.setData({ resolutionPhotoLoading: false });
    }
  },

  onResolutionPhotoCameraError(error) {
    console.error("[YHZZ_detail] 内嵌相机异常:", error);
    wx.showToast({ title: "相机不可用，请检查相机权限", icon: "none" });
    this.closeResolutionPhotoCamera();
  },

  handleResolutionPhotoPreview() {
    const path = this.data.resolutionPhotoTempPath;
    if (!path) return;
    wx.previewImage({ current: path, urls: [path] });
  },

  handleResolutionPhotoDelete() {
    if (this.data.isReadOnly || this.data.resolutionPhotoLoading) return;
    this.setData({
      resolutionPhotoTempPath: "",
      resolutionPhotoTime: "",
      resolutionPhotoLocationText: "",
      resolutionPhotoLatitude: "",
      resolutionPhotoLongitude: "",
    });
  },

  async createResolutionPhotoWatermarkImage({ photoPath, photoTimeText }) {
    const imageInfo = await new Promise((resolve, reject) => {
      wx.getImageInfo({ src: photoPath, success: resolve, fail: reject });
    });
    const { width, height } = buildPhotoCheckinExportSize({
      width: imageInfo.width,
      height: imageInfo.height,
    });
    const padding = Math.max(24, Math.round(width * 0.025));
    const fontSize = Math.max(24, Math.round(width * 0.026));
    const lines = this.getResolutionPhotoWatermarkLines(photoTimeText);
    this.setData({
      resolutionPhotoCanvasWidth: width,
      resolutionPhotoCanvasHeight: height,
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });

    const ctx = wx.createCanvasContext(RESOLUTION_PHOTO_CANVAS_ID, this);
    ctx.drawImage(photoPath, 0, 0, width, height);
    const lineHeight = Math.round(fontSize * 1.45);
    const textTop = height - padding - lineHeight * lines.length;
    ctx.setFontSize(fontSize);
    lines.forEach((line, index) => {
      const y = textTop + lineHeight * (index + 0.72);
      ctx.setFillStyle("rgba(0, 0, 0, 0.48)");
      ctx.fillText(line, padding + 2, y + 2);
      ctx.setFillStyle("rgba(255, 255, 255, 0.92)");
      ctx.fillText(line, padding, y);
    });
    await new Promise((resolve) => {
      ctx.draw(false, resolve);
    });

    return new Promise((resolve, reject) => {
      wx.canvasToTempFilePath(
        {
          canvasId: RESOLUTION_PHOTO_CANVAS_ID,
          width,
          height,
          destWidth: width,
          destHeight: height,
          fileType: "jpg",
          quality: 0.82,
          success: (res) => resolve(res.tempFilePath),
          fail: reject,
        },
        this,
      );
    });
  },

  async fetchLatestDetail(id) {
    const res = await request({
      url: `/yw_yhzz/${id}`,
      method: "GET",
    });
    return res?.statusCode === 200 ? res.data : null;
  },

  async onReceiveOrder() {
    if (this.data.submitting) return;
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({ content: "登录后可接单，是否登录？" });
      return;
    }

    if (!this.data.isLoaded) {
      wx.showLoading({ title: "同步数据中..." });
      await this.fetchDetail(this.data.id);
      wx.hideLoading();
      if (!this.data.isLoaded) {
        wx.showToast({ title: "数据未就绪，请稍后", icon: "none" });
        return;
      }
    }

    const { id, editForm, detail } = this.data;
    if (!id) {
      wx.showToast({ title: "缺少记录ID", icon: "none" });
      return;
    }
    if (Number(detail?.is_resolved) === 1) {
      wx.showToast({ title: "记录已解决，不可修改", icon: "none" });
      return;
    }

    const latest = await this.fetchLatestDetail(id).catch(() => null);
    const effectiveDetail = latest ? normalizeYhzzDetail(latest) : detail || {};
    if (Number(effectiveDetail?.is_resolved) === 1) {
      if (latest) this.initFromItem(latest);
      wx.showToast({ title: "记录已解决，不可修改", icon: "none" });
      return;
    }

    const userInfo = auth.getUserInfo?.() || {};
    const userIdentifiers = getUserIdentifiers(userInfo);
    const currentUserName = getUserDisplayName(userInfo) || userIdentifiers[0] || "";
    const inputReceiverName = normalizeUserText(editForm.support_staff_name);
    const receiverName = effectiveDetail?.hazard_receiver || "";
    const alreadyReceived = Boolean(receiverName);
    const isOwner = userIdentifiers.some((identifier) => isSameUser(receiverName, identifier));
    if (alreadyReceived && !isOwner) {
      if (latest) this.initFromItem(latest);
      wx.showToast({
        title: receiverName ? `已被${receiverName}接单` : "记录已被接单",
        icon: "none",
      });
      return;
    }
    if (!inputReceiverName && !currentUserName) {
      wx.showToast({ title: "请填写接单人", icon: "none" });
      return;
    }

    const receiverContact =
      normalizeUserText(editForm.support_staff_contact) ||
      normalizeUserText(effectiveDetail.hazard_receiver_contact) ||
      normalizeUserText(getUserContact(userInfo));
    if (!receiverContact) {
      wx.showToast({ title: "请填写接单人联系方式", icon: "none" });
      return;
    }

    const resolutionMethod = normalizeUserText(
      editForm.resolution_method || effectiveDetail.resolution_method,
    );
    if (this.data.isReceivedOrder && !resolutionMethod) {
      wx.showToast({ title: "请填写解决方式", icon: "none" });
      return;
    }

    const selectedTime = normalizeDateTimeMinuteString(editForm.support_time);
    if (!selectedTime) {
      wx.showToast({
        title: this.data.isPendingOrder ? "请选择接单时间" : "请选择解决时间",
        icon: "none",
      });
      return;
    }

    const pendingTempNames = (this.data.tempStaffNames || []).filter((name) =>
      String(name || "").trim(),
    );
    const receiver =
      mergeStaffNames(inputReceiverName || receiverName || currentUserName, [
        this.data.assistStaffText,
        ...pendingTempNames,
      ]) || currentUserName;

    const selectedDateTime = toApiDateTimeString(selectedTime);
    const payload = {
      hazard_receiver: receiver,
      hazard_receiver_contact: receiverContact,
      proposed_solution: editForm.resolution_progress || effectiveDetail.proposed_solution || "",
      resolution_method: resolutionMethod,
    };

    if (this.data.isReceivedOrder) {
      wx.showModal({
        title: "确认提交",
        content: "提交，请确认是否提交。",
        confirmText: "确认",
        cancelText: "取消",
        success: async (res) => {
          if (!res.confirm) return;
          await this.submitUpdate({
            ...payload,
            is_resolved: 1,
            resolution_time: selectedDateTime,
          });
        },
      });
      return;
    }

    await this.submitUpdate({
      ...payload,
      is_resolved: 0,
      updated_at: selectedDateTime,
    });
  },

  async onRevokeOrder() {
    if (this.data.submitting) return;
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({ content: "登录后可撤销接单，是否登录？" });
      return;
    }
    if (Number(this.data.detail?.is_resolved) === 1) return;
    if (!this.data.isReceivedOrder) return;
    if (!this.data.isOrderOwner) {
      wx.showToast({ title: "仅接单人可撤销", icon: "none" });
      return;
    }

    wx.showModal({
      title: "确认撤销",
      content: "撤销后记录将回到待接单状态，确认继续？",
      confirmText: "确认",
      cancelText: "取消",
      success: async (res) => {
        if (!res.confirm) return;
        await this.submitUpdate(
          {
            hazard_receiver: null,
            hazard_receiver_contact: null,
            is_resolved: 0,
            resolution_time: null,
            resolution_method: null,
          },
          { successToastTitle: "撤销成功", navigateBack: false },
        );
      },
    });
  },

  async submitUpdate(payload, options = {}) {
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({ content: "登录后可提交修改，是否登录？" });
      return;
    }
    const { id } = this.data;
    this.setData({ submitting: true });

    try {
      const res = await request({
        url: `/yw_yhzz/${id}`,
        method: "PUT",
        data: payload,
      });

      if (res.statusCode === 200) {
        const nextDetail = normalizeYhzzDetail({
          ...this.data.detail,
          ...payload,
          ...(res.data || {}),
        });
        wx.setStorageSync("yhzz_store_need_refresh", true);
        this.initFromItem(nextDetail);
        wx.showToast({
          title: options.successToastTitle || "更新成功",
          icon: "success",
        });
        if (options.navigateBack !== false) {
          setTimeout(() => wx.navigateBack(), 800);
        }
      } else {
        const msg = formatApiErrorDetail(res.data?.detail) || "更新失败";
        wx.showToast({ title: msg, icon: "none" });
      }
    } catch (err) {
      wx.showToast({ title: "网络错误", icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
