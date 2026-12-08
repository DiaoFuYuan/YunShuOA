const auth = require("../../../utils/session/auth");
const {
  request,
  uploadFile,
  getBaseUrl,
  buildUrl,
} = require("../../../utils/network/request");
const { formatTime } = require("../../../utils/format/dateTime");
const themeBehavior = require("../../../utils/ui/themeBehavior");

const CITY_OPTIONS = [
  { label: "市公司", value: "市公司" },
  { label: "船山分公司", value: "船山分公司" },
  { label: "安居分公司", value: "安居分公司" },
  { label: "大英分公司", value: "大英分公司" },
  { label: "射洪分公司", value: "射洪分公司" },
  { label: "蓬溪分公司", value: "蓬溪分公司" },
];

const TERMINAL_TYPE_OPTIONS = [
  { label: "台式机", value: "台式机" },
  { label: "笔记本", value: "笔记本" },
  { label: "打印机", value: "打印机" },
  { label: "外设", value: "外设" },
  { label: "其他", value: "其他" },
];

const OS_TYPE_OPTIONS = [
  { label: "Windows", value: "Windows" },
  { label: "Linux", value: "Linux" },
  { label: "macOS", value: "macOS" },
  { label: "Android", value: "Android" },
  { label: "iOS", value: "iOS" },
  { label: "其他", value: "其他" },
];

function resolveMediaType(file) {
  const raw = String(
    file?.type || file?.mediaType || file?.fileType || "",
  ).toLowerCase();
  if (raw.includes("video")) return "video";
  if (raw.includes("image")) return "image";
  const url = String(file?.url || file?.path || file?.tempFilePath || "");
  if (/\.(mp4|mov|avi|mkv|flv|wmv)$/i.test(url)) return "video";
  return "image";
}

function resolveDisplayUrl(url) {
  if (!url) return "";
  if (/^https?:\/\//.test(url)) return url;
  return buildUrl(url.startsWith("/") ? url : `/${url}`);
}

function resolveSubmitUrl(url) {
  if (!url) return "";
  if (url.startsWith("/")) return url;
  const baseUrl = getBaseUrl();
  const origin = baseUrl.replace(/\/api\/?$/i, "");
  if (url.startsWith(baseUrl)) return url.replace(baseUrl, "");
  if (url.startsWith(origin)) return url.replace(origin, "");
  return url;
}

function resolveReportDate(value) {
  if (!value) return "";
  return String(value).split(" ")[0];
}

Page({
  behaviors: [themeBehavior],

  data: {
    formData: {
      applicant_name: "",
      record_date: "",
      city_district: "",
      office_location: "",
      terminal_type: "",
      os_type: "",
      asset_no: "",
      contact_phone: "",
      issue_title: "",
      issue_description: "",
    },
    fileList: [],
    uploadingCount: 0,
    submitting: false,
    pickerVisible: false,
    pickerTitle: "",
    pickerOptions: [],
    pickerValue: [],
    pickerKey: "",
    datePickerVisible: false,
  },

  onLoad() {
    this.initFormData();
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: "/pages/home/index",
    });
  },

  async initFormData() {
    try {
      let userInfo = await auth.fetchMe();
      if (!userInfo) userInfo = auth.getUserInfo();

      const now = new Date();
      const formattedDate = formatTime(now).replace(/\//g, "-");

      let cityDistrict = "";
      const department = userInfo?.department || "";
      if (department.includes("/")) {
        const parts = department.split("/").map((p) => p.trim());
        if (parts.length >= 2) {
          cityDistrict = parts[1];
        }
      }

      this.setData({
        "formData.applicant_name":
          userInfo?.real_name || userInfo?.nickname || "",
        "formData.contact_phone": userInfo?.phone || userInfo?.phonenumber || "",
        "formData.city_district": cityDistrict,
        "formData.record_date": formattedDate,
      });
    } catch (error) {
      console.error("[home/BGWH] initFormData failed:", error);
      const now = new Date();
      const formattedDate = formatTime(now).replace(/\//g, "-");
      this.setData({
        "formData.record_date": formattedDate,
      });
    }
  },

  onInputChange(e) {
    const { key } = e.currentTarget.dataset;
    const { value } = e.detail;
    this.setData({
      [`formData.${key}`]: value,
    });
  },

  onPickerClick(e) {
    const { key } = e.currentTarget.dataset;
    let options = [];
    let title = "";

    if (key === "city_district") {
      options = CITY_OPTIONS;
      title = "选择市/区县";
    } else if (key === "terminal_type") {
      options = TERMINAL_TYPE_OPTIONS;
      title = "选择终端类型";
    } else if (key === "os_type") {
      options = OS_TYPE_OPTIONS;
      title = "选择终端系统";
    }

    const currentValue = this.data.formData[key];
    this.setData({
      pickerVisible: true,
      pickerTitle: title,
      pickerOptions: options,
      pickerValue: currentValue ? [currentValue] : [],
      pickerKey: key,
    });
  },

  onPickerConfirm(e) {
    const { value } = e.detail;
    const { pickerKey } = this.data;
    this.setData({
      [`formData.${pickerKey}`]: value[0],
      pickerVisible: false,
    });
  },

  onPickerCancel() {
    this.setData({ pickerVisible: false });
  },

  onDatePickerClick() {
    this.setData({ datePickerVisible: true });
  },

  onDateConfirm(e) {
    const { value } = e.detail;
    this.setData({
      "formData.record_date": value,
      datePickerVisible: false,
    });
  },

  onDateCancel() {
    this.setData({ datePickerVisible: false });
  },

  onAddFile(e) {
    const { files } = e.detail;
    const { fileList } = this.data;

    const validFiles = files.filter((file) => {
      const mediaType = resolveMediaType(file);
      const sizeMB = Number(file.size) / 1024 / 1024;
      if (!Number.isFinite(sizeMB)) return true;
      if (mediaType === "image" && sizeMB > 5) {
        wx.showToast({ title: `图片 ${file.name || ""} 超过5M`, icon: "none" });
        return false;
      }
      if (mediaType === "video" && sizeMB > 200) {
        wx.showToast({ title: `视频 ${file.name || ""} 超过200M`, icon: "none" });
        return false;
      }
      return true;
    });

    if (validFiles.length === 0) return;

    const pendingFiles = validFiles.map((file) => ({
      ...file,
      uid: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      type: resolveMediaType(file),
      status: "loading",
    }));

    this.setData({
      fileList: [...fileList, ...pendingFiles],
      uploadingCount: this.data.uploadingCount + pendingFiles.length,
    });

    pendingFiles.forEach((file) => {
      this.uploadFileToServer(file);
    });
  },

  onRemoveFile(e) {
    const { index } = e.detail;
    const { fileList } = this.data;
    fileList.splice(index, 1);
    this.setData({ fileList });
  },

  onPreviewFile(e) {
    const { file } = e.detail;
    if (resolveMediaType(file) === "video") {
      wx.previewMedia({
        sources: [{ url: file.url, type: "video" }],
      });
    } else {
      wx.previewImage({
        urls: this.data.fileList
          .filter((f) => resolveMediaType(f) === "image")
          .map((f) => f.url),
        current: file.url,
      });
    }
  },

  uploadFileToServer(file) {
    const filePath = file?.url || file?.path || file?.tempFilePath || "";
    if (!filePath) {
      this.updateFileStatus(file.uid, { status: "error" });
      this.updateUploadingCount(-1);
      wx.showToast({ title: "文件路径无效", icon: "none" });
      return;
    }

    const mediaType = resolveMediaType(file);
    const uploadUrl =
      mediaType === "video" ? "/bgwh/upload/video" : "/bgwh/upload/image";

    uploadFile({
      url: uploadUrl,
      filePath,
      name: "file",
    })
      .then((res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data) {
          const fileUrl = res.data.url || "";
          if (fileUrl) {
            this.updateFileStatus(file.uid, {
              status: "done",
              url: resolveDisplayUrl(fileUrl),
              remoteUrl: fileUrl,
              type: mediaType,
            });
            return;
          }
        }

        const errorText =
          res.data?.detail || res.data?.message || "上传失败";
        this.updateFileStatus(file.uid, { status: "error" });
        wx.showToast({ title: errorText, icon: "none" });
      })
      .catch((err) => {
        const errorText =
          err?.data?.detail || err?.data?.message || "上传失败，请重试";
        this.updateFileStatus(file.uid, { status: "error" });
        wx.showToast({ title: errorText, icon: "none" });
      })
      .finally(() => {
        this.updateUploadingCount(-1);
      });
  },

  updateFileStatus(uid, patch) {
    if (!uid) return;
    const { fileList } = this.data;
    const index = fileList.findIndex((item) => item.uid === uid);
    if (index < 0) return;
    const nextList = [...fileList];
    nextList[index] = { ...nextList[index], ...patch };
    this.setData({ fileList: nextList });
  },

  updateUploadingCount(delta) {
    const nextCount = Math.max(0, this.data.uploadingCount + delta);
    this.setData({ uploadingCount: nextCount });
  },

  validateForm(data) {
    if (!data.city_district) {
      wx.showToast({ title: "请选择市/区县", icon: "none" });
      return false;
    }
    if (!data.terminal_type) {
      wx.showToast({ title: "请选择终端类型", icon: "none" });
      return false;
    }
    if (!data.os_type) {
      wx.showToast({ title: "请选择终端系统", icon: "none" });
      return false;
    }
    if (!data.issue_title) {
      wx.showToast({ title: "请输入故障概述", icon: "none" });
      return false;
    }
    if (!data.issue_description) {
      wx.showToast({ title: "请填写详细描述", icon: "none" });
      return false;
    }
    return true;
  },

  async onSubmit() {
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录后可提交申请，是否登录？",
      });
      return;
    }

    const { formData, fileList, uploadingCount } = this.data;
    if (uploadingCount > 0) {
      wx.showToast({ title: "文件上传中，请稍后提交", icon: "none" });
      return;
    }
    const hasUploadError = fileList.some((file) => file.status === "error");
    if (hasUploadError) {
      wx.showToast({ title: "存在上传失败的文件，请删除后再试", icon: "none" });
      return;
    }
    if (!this.validateForm(formData)) return;

    wx.showModal({
      title: "提交确认",
      content: "确定要提交这条办公终端维护申请吗？",
      confirmColor: "#2979ff",
      success: (res) => {
        if (!res.confirm) return;
        this.executeSubmit(formData);
      },
    });
  },

  async executeSubmit(formData) {
    this.setData({ submitting: true });
    try {
      const { fileList } = this.data;
      const faultImages = fileList
        .filter((item) => resolveMediaType(item) === "image")
        .map((item) => resolveSubmitUrl(item.remoteUrl || item.url))
        .filter(Boolean);
      const faultVideos = fileList
        .filter((item) => resolveMediaType(item) === "video")
        .map((item) => resolveSubmitUrl(item.remoteUrl || item.url))
        .filter(Boolean);

      const payload = {
        name: formData.applicant_name,
        report_date: resolveReportDate(formData.record_date),
        city_or_county: formData.city_district,
        office_location: formData.office_location,
        terminal_type: formData.terminal_type,
        terminal_system: formData.os_type,
        asset_number: formData.asset_no,
        contact_phone: formData.contact_phone,
        fault_desc: formData.issue_title,
        detail_desc: formData.issue_description,
        fault_images: faultImages,
        fault_videos: faultVideos,
      };

      const res = await request({
        url: "/bgwh/",
        method: "POST",
        data: payload,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        wx.showToast({
          title: "提交成功",
          icon: "success",
          duration: 2000,
        });
        setTimeout(() => {
          wx.navigateBack();
        }, 2000);
        return;
      }

      const errorText = res.data?.detail || res.data?.message || "提交失败";
      this.showError(errorText);
    } catch (error) {
      console.error("[home/BGWH] submit failed:", error);
      this.showError("网络请求失败，请稍后重试");
    } finally {
      this.setData({ submitting: false });
    }
  },

  showError(message) {
    wx.showToast({
      title: message,
      icon: "none",
      duration: 2000,
    });
  },
});
