const phoneInput = require("../utils/phoneInput");
const { checkPhoneDuplicate } = require("../../../../../utils/workOrder/phoneDuplicateCheck");
const auth = require("../../../../../utils/session/auth");
const { request, uploadFile } = require("../../../../../utils/network/request");
const { buildSubmitterPayload } = require("../../../../../utils/workOrder/workOrderOwnership");
const { resolveChooseMediaVideo, uploadQjglPhoto, uploadQjglVideo } = require("../utils/videoMedia");

const OTHER_CARRIER_OPTIONS = ["电信", "联通", "广电"];

const CARRIER_ICONS = {
  "电信": "/static/app/carrier-telecom.png",
  "联通": "/static/app/carrier-unicom.png",
  "广电": "/static/app/carrier-cbn.png",
};

const GENDER_OPTIONS = ["男", "女"];

function padNumber(value) {
  return String(value).padStart(2, "0");
}

function formatDateTime(date = new Date()) {
  const pad = (v) => String(v).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function generateWorkOrderNo(date = new Date()) {
  const ts = formatDateTime(date);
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

function imageToBase64(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: "base64",
      success: (res) => resolve(res.data),
      fail: reject,
    });
  });
}

function createInitialFormData() {
  return {
    local_number: "",
    remote_number: "",
    remote_attribution: "",
    handling_entity: "",
    customer_name: "",
    id_number: "",
    address: "",
    gender: "",
    ethnicity: "",
    id_card_image_temp_path: "",
    id_card_image_name: "",
    video_temp_path: "",
    video_thumb_path: "",
    video_name: "",
    video_duration: 0,
    image_temp_paths: [],
    image_names: [],
    customer_intention: "",
    supplementary_info: "",
  };
}

Page({
  data: {
    carrierOptions: OTHER_CARRIER_OPTIONS,
    carrierIcons: CARRIER_ICONS,
    genderOptions: GENDER_OPTIONS,
    formData: createInitialFormData(),
    operatorPhone: "",
    submitting: false,
    uploading: false,
    uploadStatus: "",
    idCardRecognizing: false,
    idCardStatus: "",
    genderPickerIndex: -1,
  },

  onLoad() {
    const userInfo = auth.getUserInfo() || {};
    const realName = userInfo.real_name || userInfo.realName || userInfo.name || "";
    this.setData({
      operatorPhone: userInfo.phonenumber || userInfo.phone || "",
      "formData.handling_entity": realName,
    });
  },

  handleBack() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  // ── Input ──────────────────────────────────────────────

  ...phoneInput,

  onCarrierChange(e) {
    this.setData({ "formData.remote_attribution": e.detail.value });
  },

  onIntentionChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    this.setData({ "formData.customer_intention": values[values.length - 1] || "" });
  },

  // ── Gender Picker ──────────────────────────────────────

  onGenderPickerTap() {
    const idx = GENDER_OPTIONS.indexOf(this.data.formData.gender);
    this.setData({ genderPickerIndex: idx >= 0 ? idx : 0 });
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
    this.setData({ "formData.gender": gender });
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

  startRecognize() {
    const filePath = this.data.formData.id_card_image_temp_path;
    if (!filePath) return;
    this.recognizeIdCard(filePath);
  },

  async recognizeIdCard(filePath) {
    if (this.data.idCardRecognizing) return;
    this.setData({ idCardRecognizing: true, idCardStatus: "recognizing" });

    try {
      let base64 = await imageToBase64(filePath);
      base64 = base64.replace(/[\r\n\s]/g, "");

      const resp = await request({
        url: "/sc_qjgl/idcard/recognize",
        method: "POST",
        data: { image: base64 },
      });

      console.log("[OCR] statusCode:", resp.statusCode);
      console.log("[OCR] data:", JSON.stringify(resp.data));

      if (resp.statusCode !== 200) {
        this.setData({ idCardStatus: "failed" });
        return;
      }

      const payload = resp.data;
      if (payload.state !== "OK" || !payload.body) {
        this.setData({ idCardStatus: "failed" });
        return;
      }

      const result = payload.body;
      const updates = {};
      if (result.name) updates["formData.customer_name"] = result.name;
      if (result.sex) updates["formData.gender"] = result.sex;
      if (result.ethnicity) updates["formData.ethnicity"] = result.ethnicity;
      if (result.address) updates["formData.address"] = result.address;
      if (result.id) updates["formData.id_number"] = result.id;

      if (Object.keys(updates).length > 0) {
        this.setData(updates);
        this.setData({ idCardStatus: "" });
        if (result.sex) {
          const idx = GENDER_OPTIONS.indexOf(result.sex);
          if (idx >= 0) this.setData({ genderPickerIndex: idx });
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

  removeIdCardImage() {
    this.setData({
      "formData.id_card_image_temp_path": "",
      "formData.id_card_image_name": "",
      idCardStatus: "",
    });
  },

  // ── Video (optional) ───────────────────────────────────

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
        if (fileSize > 100 * 1024 * 1024) {
          wx.showToast({ title: "视频不能超过100MB", icon: "none" });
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

  // ── Images (multi) ─────────────────────────────────────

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
        files.forEach((file) => {
          if (file.tempFilePath) newPaths.push(file.tempFilePath);
        });
        if (newPaths.length === 0) return;
        this.setData({
          "formData.image_temp_paths": [...this.data.formData.image_temp_paths, ...newPaths],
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
    wx.previewImage({ current: urls[index] || urls[0], urls });
  },

  removeImage(e) {
    const index = e.currentTarget.dataset.index;
    const paths = [...this.data.formData.image_temp_paths];
    if (index < 0 || index >= paths.length) return;
    paths.splice(index, 1);
    this.setData({ "formData.image_temp_paths": paths });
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
    if (!formData.image_temp_paths || formData.image_temp_paths.length === 0) {
      return { valid: false, message: "请至少上传1张现场照片" };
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

    this.setData({ uploading: true, uploadStatus: "正在校验号码…" });
    const onUploadStatus = (uploadStatus) => this.setData({ uploadStatus });

    try {
      const { local_number, remote_number } = this.data.formData;
      if (local_number === remote_number) {
        throw new Error("本网号码和异网号码不能相同");
      }
      const phones = [local_number, remote_number];
      const results = await Promise.all(phones.map((phone) =>
        checkPhoneDuplicate(phone, { endpoint: "/sc_qjgl/" })
      ));
      if (results.some((result) => result.duplicate)) throw new Error("该号码已存在");

      let videoUrl = "";
      const imageUrls = [];

      if (this.data.formData.video_temp_path) {
        videoUrl = await uploadQjglVideo(this.data.formData.video_temp_path, uploadFile, onUploadStatus);
      }

      // Upload images
      for (let i = 0; i < this.data.formData.image_temp_paths.length; i++) {
        const url = await uploadQjglPhoto(this.data.formData.image_temp_paths[i], uploadFile, onUploadStatus, i + 1);
        imageUrls.push(url);
      }

      this.setData({ uploading: false, submitting: true });

      const submitterUserInfo = auth.getUserInfo() || {};
      const submitData = {
        work_order_no: generateWorkOrderNo(),
        local_number: this.data.formData.local_number,
        remote_number: this.data.formData.remote_number,
        remote_attribution: this.data.formData.remote_attribution,
        handling_entity: this.data.formData.handling_entity || "",
        customer_name: this.data.formData.customer_name,
        id_number: this.data.formData.id_number,
        address: this.data.formData.address,
        gender: this.data.formData.gender,
        ethnicity: this.data.formData.ethnicity,
        video_path: videoUrl || undefined,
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
        wx.showToast({ title: "提交成功", icon: "success" });
        const userInfo = auth.getUserInfo() || {};
        const realName = userInfo.real_name || userInfo.realName || userInfo.name || "";
        const newForm = createInitialFormData();
        newForm.handling_entity = realName;
        this.setData({ formData: newForm });
      } else {
        wx.showToast({ title: extractApiErrorMessage(res?.data) || "提交失败", icon: "none" });
      }
    } catch (error) {
      console.error("QJGL submit failed:", error);
      wx.showToast({ title: extractApiErrorMessage(error?.data) || error.message || "提交失败", icon: "none" });
    } finally {
      this.setData({ submitting: false, uploading: false, uploadStatus: "" });
    }
  },
});
