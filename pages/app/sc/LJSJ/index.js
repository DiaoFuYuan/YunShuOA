let collection;
let local;
let remote;
let LIMITS;
let chooseMedia;
let chooseMessageFile;
let formatSize;
let extensionOf;
let baseName;

function loadCollection() {
  if (!collection) {
    collection = require.async("../QZSJ/collection/index.js").then((modules) => {
      ({ local, remote } = modules);
      LIMITS = modules.limits.intel;
      ({ chooseMedia, chooseMessageFile } = modules.media);
      ({ formatSize, extensionOf, baseName } = modules.format);
    }).catch((error) => {
      collection = null;
      throw error;
    });
  }
  return collection;
}

// 信息类型（预置五类）
const INFO_TYPE_OPTIONS = ["作战类", "通报类", "政策类", "基础信息类", "网络类"].map((label) => ({
  value: label,
  label,
}));

const ERRORS = {
  infoType: "请选择信息类型",
  infoName: "请填写信息名称",
  infoBrief: "请填写信息简述",
};

const FIELD_ORDER = ["infoType", "infoName", "infoBrief", "attachments"];

let seed = 0;

function emptyForm() {
  return {
    infoType: "",
    infoName: "",
    infoBrief: "",
  };
}

function makeId() {
  seed += 1;
  return `i${Date.now().toString(36)}${seed.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function toast(title) {
  wx.showToast({ title, icon: "none" });
}

Page({
  data: {
    statusBarHeight: 20,
    form: emptyForm(),
    counters: { infoBrief: 0 },
    errors: {},
    typeOptions: INFO_TYPE_OPTIONS,
    sheetVisible: false,
    photos: [],
    files: [],
    submitting: false,
    submittedRecord: null,
    accessAllowed: false,
    checkingAccess: true,
    accessMessage: "",
    receipt: { visible: false, no: "", time: "" },
    scrollInto: "",
  },

  onLoad() {
    this.collectionDisposed = false;
    this.setData({ form: emptyForm() });
  },
  onShow() {
    if (this.collectionReady) return remote.checkAccess(this, "intel");
    this.setData({ checkingAccess: true, accessMessage: "" });
    return loadCollection().then(() => {
      if (this.collectionDisposed) return;
      if (!this.collectionReady) {
        local.restoreDraft(this, "intel");
        this.collectionReady = true;
      }
      return remote.checkAccess(this, "intel");
    }).catch(() => {
      if (!this.collectionDisposed) {
        this.setData({ checkingAccess: false, accessMessage: "页面加载失败，请重试" });
      }
    });
  },
  onRetryAccess() {
    return this.onShow();
  },
  onHide() {
    if (this.collectionReady) local.keepDraft(this, "intel");
  },
  onUnload() {
    if (this.collectionReady) local.keepDraft(this, "intel");
    this.collectionDisposed = true;
  },
  onNavBack() {
    if (this.data.submitting) return;
    if (local) local.goBack();
    else if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.switchTab({ url: "/pages/app/index" });
  },
  onPreview(e) {
    remote.preview(this, e.currentTarget.dataset);
  },
  onMediaError(e) {
    return remote.refreshMedia(this, e.currentTarget.dataset);
  },

  /* ---------- 表单 ---------- */
  onInput(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    const value = e.detail.value;
    const updates = { [`form.${field}`]: value };
    if (field === "infoBrief") {
      updates["counters.infoBrief"] = value.length;
    }
    if (this.data.errors[field]) {
      updates[`errors.${field}`] = "";
    }
    this.setData(updates);
  },

  openTypeSheet() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({ sheetVisible: true });
  },

  closeTypeSheet() {
    this.setData({ sheetVisible: false });
  },

  onTypePick(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({
      "form.infoType": e.detail.value,
      sheetVisible: false,
      "errors.infoType": "",
    });
  },

  /* ---------- 附件 ---------- */
  addPhotos(files) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    if (!files || !files.length) return;

    const current = this.data.photos;
    const totalLeft = LIMITS.totalCount - (current.length + this.data.files.length);
    if (totalLeft <= 0) {
      toast(`附件总数最多 ${LIMITS.totalCount} 个`);
      return;
    }

    const left = Math.min(LIMITS.imageCount - current.length, totalLeft);
    if (left <= 0) {
      toast(`截图最多添加 ${LIMITS.imageCount} 张`);
      return;
    }

    const accepted = [];
    for (let index = 0; index < files.length && accepted.length < left; index += 1) {
      const file = files[index];
      const size = Number(file.size) || 0;
      if (size > LIMITS.imageSize) {
        toast(`截图不能超过 ${LIMITS.imageSize / 1024 / 1024}MB`);
        continue;
      }
      const localPath = file.tempFilePath || file.path || "";
      if (!localPath) continue;

      accepted.push({
        id: makeId(),
        type: "image",
        localPath,
        cover: file.thumbTempFilePath || localPath,
        name: file.name || baseName(localPath),
        size,
        status: "ready",
        fileId: "",
        url: "",
      });
    }

    if (!accepted.length) return;

    this.setData({ photos: current.concat(accepted) });
  },

  addFiles(files) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    if (!files || !files.length) return;

    const current = this.data.files;
    const totalLeft = LIMITS.totalCount - (this.data.photos.length + current.length);
    if (totalLeft <= 0) {
      toast(`附件总数最多 ${LIMITS.totalCount} 个`);
      return;
    }

    const left = Math.min(LIMITS.fileCount - current.length, totalLeft);
    if (left <= 0) {
      toast(`文件最多添加 ${LIMITS.fileCount} 个`);
      return;
    }

    const accepted = [];
    for (let index = 0; index < files.length && accepted.length < left; index += 1) {
      const file = files[index];
      if (!(file.path || file.tempFilePath)) continue;
      if (/\.(mp4|mov|m4v|avi|mkv|3gp|webm)$/i.test(file.name || "")) {
        toast("不支持视频");
        continue;
      }
      const size = Number(file.size) || 0;
      if (size > LIMITS.fileSize) {
        toast(`文件不能超过 ${LIMITS.fileSize / 1024 / 1024}MB`);
        continue;
      }

      accepted.push({
        id: makeId(),
        type: "file",
        name: file.name || baseName(file.path),
        ext: extensionOf(file.name || file.path),
        size,
        sizeText: formatSize(size),
        localPath: file.path || file.tempFilePath,
        status: "ready",
        fileId: "",
        url: "",
      });
    }

    if (!accepted.length) return;

    this.setData({ files: current.concat(accepted) });
  },

  onRemovePhoto(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const id = e.currentTarget.dataset.id;
    return remote.removeAttachment(this, "photos", id);
  },

  onRemoveFile(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const id = e.currentTarget.dataset.id;
    return remote.removeAttachment(this, "files", id);
  },

  async onScreenshot() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const owner = this.collectionOwner;
    try {
      const remaining = LIMITS.totalCount - (this.data.photos.length + this.data.files.length);
      if (remaining <= 0) {
        toast(`附件总数最多 ${LIMITS.totalCount} 个`);
        return;
      }
      if (this.data.photos.length >= LIMITS.imageCount) {
        toast(`截图最多 ${LIMITS.imageCount} 张`);
        return;
      }
      const res = await chooseMedia({
        count: Math.min(LIMITS.imageCount - this.data.photos.length, remaining),
        mediaType: ["image"],
        sourceType: ["album", "camera"],
        sizeType: ["compressed"],
      });
      if (res && res.tempFiles) {
        await remote.acceptPickedFiles(this, owner, () => this.addPhotos(res.tempFiles));
      }
    } catch (err) {
      toast("选择截图失败");
    }
  },

  async onFile() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const owner = this.collectionOwner;
    try {
      if (
        this.data.files.length >= LIMITS.fileCount ||
        this.data.photos.length + this.data.files.length >= LIMITS.totalCount
      ) {
        toast("附件数量已达上限");
        return;
      }
      const res = await chooseMessageFile({
        count: Math.min(
          LIMITS.fileCount - this.data.files.length,
          LIMITS.totalCount - this.data.photos.length - this.data.files.length,
        ),
        type: "file",
        extension: [
          "pdf",
          "doc",
          "docx",
          "xls",
          "xlsx",
          "ppt",
          "pptx",
          "txt",
          "csv",
          "zip",
          "rar",
          "7z",
        ],
      });
      if (res && res.tempFiles) {
        await remote.acceptPickedFiles(this, owner, () => this.addFiles(res.tempFiles));
      }
    } catch (err) {
      toast("选择文件失败");
    }
  },

  /* ---------- 校验与提交 ---------- */
  validate() {
    const { form } = this.data;
    const errors = {};

    if (!form.infoType) errors.infoType = ERRORS.infoType;
    if (!form.infoName.trim()) errors.infoName = ERRORS.infoName;
    if (!form.infoBrief.trim()) errors.infoBrief = ERRORS.infoBrief;

    return errors;
  },

  async onSubmit() {
    if (this.data.submitting || this.removingFile) return;
    if (this.data.submittedRecord) {
      this.setData({ "receipt.visible": true });
      return;
    }
    if (!this.data.accessAllowed) {
      toast(this.data.accessMessage || "请先完成权限验证");
      return;
    }

    const errors = this.validate();
    if (Object.keys(errors).length) {
      this.setData({ errors });
      const first = FIELD_ORDER.find((key) => errors[key]);
      this.setData({ scrollInto: `f-${first}` });
      return;
    }

    this.setData({ submitting: true });
    try {
      const result = await remote.submitWithLoading(this, "intel");
      this.setData({
        receipt: { visible: true, no: result.receipt_no, time: result.submitted_at },
      });
    } catch (err) {
      if (!this.collectionDisposed) {
        if (err.statusCode === 403 || err.statusCode === 401)
          this.setData({ accessAllowed: false, accessMessage: err.message });
        toast(err.message || "提交失败，请重试");
      }
    } finally {
      if (!this.collectionDisposed) this.setData({ submitting: false });
    }
  },

  onContinue() {
    local.clearDraft(this, "intel");
    this.typeDrafts = {};
    this.setData({
      form: emptyForm(),
      counters: { infoBrief: 0 },
      errors: {},
      photos: [],
      files: [],
      scrollInto: "",
      submittedRecord: null,
      receipt: { visible: false, no: "", time: "" },
    });
  },

  onCloseReceipt() {
    this.setData({ "receipt.visible": false });
  },
});
