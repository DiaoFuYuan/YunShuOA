const limits = require("./collection/limits");
const local = require("./collection/local");
const remote = require("./collection/form");
const { chooseMedia, chooseMessageFile } = require("./collection/media");
const { baseName, nowDateTime } = require("./collection/format");

const LIMITS = limits.evidence;
const VIDEO_EXTENSIONS = ["mp4", "mov", "m4v", "avi", "mkv", "3gp", "webm"];

function videoExtensionOf(file) {
  const name = String(file.name || file.tempFilePath || file.path || "");
  return /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() || "";
}

const TYPE_OPTIONS = [
  { value: "propaganda", label: "宣传取证" },
  { value: "handling", label: "办理取证" },
  { value: "violation", label: "违规取证" },
];

// 宣传取证：类别（预置 + 自定义）
const PROPAGANDA_CATEGORIES = ["号卡", "融合宽带", "折扣", "补贴", "单宽", "校园", "自定义"].map(
  (label) => ({ value: label, label }),
);

// 办理取证：举报类型（预置 + 自定义）
const HANDLING_TYPES = [
  "资费未公示",
  "资费未按公示要求销售",
  "低价竞争",
  "0元免费或不限量产品",
  "自定义",
].map((label) => ({ value: label, label }));

// 违规取证：举报类型（预置 + 自定义）
const VIOLATION_TYPES = [
  "代客投诉",
  "外呼异网客户",
  "金融业务产品违规",
  "拒办",
  "阻止、拖延类",
  "严禁外呼异网客户",
  "虚假宣传",
  "校园集团不能销售到公众市场",
  "线上卡不能一省发全国",
  "不提供省内基站等本地流量",
  "严禁0元免费赠送",
  "优惠超过30%",
  "报销违约金",
  "其他",
].map((label) => ({ value: label, label }));

// 办理取证：相关条例（预设多选 + 自定义）
const RELATED_CLAUSES = [
  '【"明白办放心用"专项行动42条】第6条：资费方案的"适用范围""销售渠道"表述清晰准确，不得为"特定用户""维系用户""重点用户""邀约用户""精准营销用户"或"指定渠道""特定渠道""部分渠道"等表述',
  '【"明白办放心用"专项行动42条】第8条：未经公示的资费方案不得面向公众用户销售',
  '【"明白办放心用"专项行动42条】第20条：加强渠道行为监督，渠道不得擅自更改宣传口径、业务规则和营销内容等',
  '【"明白办放心用"专项行动42条】第12条：不得使用"不限量""限速"以及不符合实际的"免费""0元"等易引发用户误解的表述进行宣传推广',
];

const ERRORS = {
  type: "请选择取证类型",
  collectedAt: "请选择取证时间",
  category: "请选择或填写类别",
  location: "请填写取证点",
  feedback: "请填写填写模板（至少 10 字）",
  reportedFrom: "请选择举报对象（DX 或 LT）",
  reportType: "请选择或填写举报类型",
  appealNumber: "请填写申诉号码",
  reportProblem: "请填写举报问题",
  evidencePoint: "请填写证据要点",
  attachments: "请至少添加 1 个凭证",
  attachmentsPro: "宣传取证仅支持照片",
};

function makeId() {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function toast(title) {
  wx.showToast({ title, icon: "none" });
}

function emptyForm() {
  return {
    type: "propaganda",
    collectedAt: nowDateTime(),
    category: "", // 宣传
    categoryCustom: "",
    location: "", // 宣传
    feedback: "", // 宣传
    reportedFrom: "", // 办理/违规
    reportType: "", // 办理/违规
    reportTypeCustom: "",
    appealNumber: "",
    reportProblem: "",
    evidencePoint: "",
    relatedClause: "", // 办理：分号分隔
  };
}

Page({
  data: {
    statusBarHeight: 20,
    form: emptyForm(),
    activeTypeLabel: "宣传取证",
    counters: { feedback: 0, reportProblem: 0, evidencePoint: 0 },
    errors: {},
    // picker 开关
    pickerVisible: false,
    fromSheetVisible: false,
    fromOptions: [
      { value: "DX", label: "DX" },
      { value: "LT", label: "LT" },
    ],
    categorySheetVisible: false,
    categoryOptions: PROPAGANDA_CATEGORIES,
    reportTypeSheetVisible: false,
    reportTypeOptions: [], // 根据当前 type 动态切换
    clauseSheetVisible: false,
    clauses: RELATED_CLAUSES.map((t) => ({ text: t, checked: false })),
    clauseCount: 0, // 弹层中当前勾选条数
    relatedClauseArr: [], // 已确认选择的相关条例（用于页面回显）
    // 附件
    attachments: [],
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
    this.setData({ form: emptyForm(), reportTypeOptions: HANDLING_TYPES });
    local.restoreDraft(this, "evidence");
  },
  onShow() {
    return remote.checkAccess(this, "evidence");
  },
  onRetryAccess() {
    return remote.checkAccess(this, "evidence");
  },
  onHide() {
    local.keepDraft(this, "evidence");
  },
  onUnload() {
    local.keepDraft(this, "evidence");
    this.collectionDisposed = true;
  },
  onNavBack() {
    if (!this.data.submitting) local.goBack();
  },
  onPreview(e) {
    remote.preview(this, e.currentTarget.dataset);
  },
  onMediaError(e) {
    return remote.refreshMedia(this, e.currentTarget.dataset);
  },

  noop() {},

  /* ---------- 类型切换 ---------- */
  onSwitchType(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const value = e.currentTarget.dataset.value;
    if (!value || value === this.data.form.type) return;
    this.typeDrafts = this.typeDrafts || {};
    this.typeDrafts[this.data.form.type] = {
      form: { ...this.data.form },
      attachments: this.data.attachments,
      relatedClauseArr: this.data.relatedClauseArr,
    };
    const saved = this.typeDrafts[value] || {
      form: { ...emptyForm(), type: value },
      attachments: [],
      relatedClauseArr: [],
    };
    this.setData({
      ...saved,
      counters: {
        feedback: saved.form.feedback.length,
        reportProblem: saved.form.reportProblem.length,
        evidencePoint: saved.form.evidencePoint.length,
      },
      activeTypeLabel: { propaganda: "宣传取证", handling: "办理取证", violation: "违规取证" }[
        value
      ],
      reportTypeOptions: value === "violation" ? VIOLATION_TYPES : HANDLING_TYPES,
      errors: {},
      scrollInto: "",
    });
  },

  /* ---------- 通用输入 ---------- */
  onInput(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    const value = e.detail.value;
    const updates = { [`form.${field}`]: value };
    if (this.data.counters[field] !== undefined) {
      updates[`counters.${field}`] = value.length;
    }
    if (this.data.errors[field]) {
      updates[`errors.${field}`] = "";
    }
    if (field === "categoryCustom") updates["errors.category"] = "";
    if (field === "reportTypeCustom") updates["errors.reportType"] = "";
    this.setData(updates);
  },

  /* ---------- 取证时间 ---------- */
  openPicker() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({ pickerVisible: true });
  },
  closePicker() {
    this.setData({ pickerVisible: false });
  },
  onTimeConfirm(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({
      "form.collectedAt": e.detail.value,
      pickerVisible: false,
      "errors.collectedAt": "",
    });
  },

  /* ---------- 举报对象 DX/LT ---------- */
  openFromSheet() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({ fromSheetVisible: true });
  },
  closeFromSheet() {
    this.setData({ fromSheetVisible: false });
  },
  onFromPick(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const { value } = e.detail;
    this.setData({
      "form.reportedFrom": value,
      fromSheetVisible: false,
      "errors.reportedFrom": "",
    });
  },

  /* ---------- 类别（宣传） / 举报类型（办理/违规） ---------- */
  openCategorySheet() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({ categorySheetVisible: true });
  },
  closeCategorySheet() {
    this.setData({ categorySheetVisible: false });
  },
  onCategoryPick(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const label = e.detail.label;
    const isCustom = label === "自定义";
    this.setData({
      "form.category": isCustom ? "__custom__" : label,
      categorySheetVisible: false,
      "form.categoryCustom": isCustom ? this.data.form.categoryCustom : "",
      "errors.category": "",
    });
  },

  openReportTypeSheet() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    this.setData({ reportTypeSheetVisible: true });
  },
  closeReportTypeSheet() {
    this.setData({ reportTypeSheetVisible: false });
  },
  onReportTypePick(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const label = e.detail.label;
    const isCustom =
      label === "自定义" || (this.data.form.type === "violation" && label === "其他");
    this.setData({
      "form.reportType": isCustom ? "__custom__" : label,
      reportTypeSheetVisible: false,
      "form.reportTypeCustom": isCustom ? this.data.form.reportTypeCustom : "",
      "errors.reportType": "",
    });
  },

  /* ---------- 相关条例（多选） ---------- */
  openClauseSheet() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    // 根据已确认的 relatedClause 回填勾选状态
    const saved = (this.data.form.relatedClause || "").split("；").filter(Boolean);
    const clauses = RELATED_CLAUSES.map((t) => ({ text: t, checked: saved.includes(t) }));
    this.setData({
      clauseSheetVisible: true,
      clauses,
      clauseCount: saved.length,
    });
  },
  closeClauseSheet() {
    this.setData({ clauseSheetVisible: false });
  },
  toggleClause(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const index = Number(e.currentTarget.dataset.index);
    const item = this.data.clauses[index];
    if (!item) return;
    this.setData({
      [`clauses[${index}].checked`]: !item.checked,
      clauseCount: this.data.clauseCount + (item.checked ? -1 : 1),
    });
  },
  confirmClause() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    // 按条例原始顺序过滤出勾选项，保证回显和提交顺序稳定
    const selected = this.data.clauses.filter((c) => c.checked).map((c) => c.text);
    this.setData({
      "form.relatedClause": selected.join("；"),
      relatedClauseArr: selected,
      clauseSheetVisible: false,
    });
  },

  /* ---------- 附件 ---------- */
  async onCamera() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const owner = this.collectionOwner;
    try {
      const res = await chooseMedia({
        count: 1,
        mediaType: ["image"],
        sourceType: ["camera"],
        sizeType: ["compressed"],
        camera: "back",
      });
      if (res && res.tempFiles) {
        await remote.acceptPickedFiles(this, owner, () => this.addMediaFiles(res.tempFiles, res.type));
      }
    } catch (err) {
      toast("打开相机失败");
    }
  },

  async onAlbum() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const owner = this.collectionOwner;
    const remaining = LIMITS.totalCount - this.data.attachments.length;
    if (remaining <= 0) {
      toast(`凭证最多 ${LIMITS.totalCount} 个`);
      return;
    }
    const typesAllowed = this.data.form.type === "propaganda" ? ["image"] : ["image", "video"];
    try {
      const res = await chooseMedia({
        count: Math.min(LIMITS.totalCount, remaining),
        mediaType: typesAllowed,
        sourceType: ["album"],
        sizeType: ["compressed"],
        maxDuration: 600,
      });
      if (res && res.tempFiles) {
        await remote.acceptPickedFiles(this, owner, () => this.addMediaFiles(res.tempFiles, res.type));
      }
    } catch (err) {
      toast("打开相册失败");
    }
  },

  async onVideo() {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const owner = this.collectionOwner;
    if (!["handling", "violation"].includes(this.data.form.type)) return;
    const remaining = LIMITS.totalCount - this.data.attachments.length;
    if (remaining <= 0) {
      toast(`凭证最多 ${LIMITS.totalCount} 个`);
      return;
    }
    try {
      const res = await chooseMessageFile({
        count: remaining,
        // file 分类排除图片和视频；extension 也只对普通文件分类有效。
        // 使用 video 让原生选择器仅展示视频，返回后再检查允许的后缀。
        type: "video",
      });
      if (res && res.tempFiles) {
        await remote.acceptPickedFiles(this, owner, () => {
          const videos = res.tempFiles.filter((file) => VIDEO_EXTENSIONS.includes(videoExtensionOf(file)));
          if (videos.length !== res.tempFiles.length) toast("添加视频仅支持视频文件");
          this.addMediaFiles(videos, "video");
        });
      }
    } catch (err) {
      toast("选择视频失败，请重试");
    }
  },

  resolveType(file, fallback) {
    const filename = file.name || file.tempFilePath || file.path || "";
    const extension = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(filename)?.[1]?.toLowerCase();
    if (extension && !VIDEO_EXTENSIONS.includes(extension)) {
      return ["jpg", "jpeg", "png", "gif", "webp", "bmp", "heic", "heif"].includes(extension) ? "image" : "file";
    }
    if (file.fileType === "image" || file.fileType === "video") return file.fileType;
    if (file.type === "image" || file.type === "video") return file.type;
    if (/\.(mp4|mov|m4v|avi|mkv|3gp|webm)(?:[?#]|$)/i.test(file.name || file.tempFilePath || file.path || "")) return "video";
    return fallback || "image";
  },

  addMediaFiles(files, fallbackType) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    if (!files || !files.length) return;
    const isPropaganda = this.data.form.type === "propaganda";
    const allowedKinds = isPropaganda ? ["image"] : ["image", "video"];

    const current = this.data.attachments;
    let count = current.length;
    if (count >= LIMITS.totalCount) {
      toast(`凭证最多 ${LIMITS.totalCount} 个`);
      return;
    }

    const accepted = [];
    for (let i = 0; i < files.length && count < LIMITS.totalCount; i++) {
      const file = files[i];
      const type = this.resolveType(file, fallbackType);
      if (!allowedKinds.includes(type)) {
        toast(isPropaganda ? "宣传取证仅支持照片" : "凭证仅支持图片或视频");
        break;
      }

      const size = Number(file.size) || 0;
      const sizeLimit = type === "image" ? LIMITS.imageSize : LIMITS.videoSize;
      if (size > sizeLimit) {
        toast(`${type === "image" ? "图片" : "视频"}不能超过 ${sizeLimit / 1024 / 1024}MB`);
        continue;
      }
      const localPath = file.tempFilePath || file.path || "";
      if (!localPath) continue;

      accepted.push({
        id: makeId(),
        type,
        localPath,
        cover: file.thumbTempFilePath || (type === "image" ? localPath : ""),
        name: file.name || baseName(localPath),
        size,
        status: "ready",
        fileId: "",
        url: "",
      });
      count += 1;
    }
    if (!accepted.length) return;

    this.setData({ attachments: current.concat(accepted), "errors.attachments": "" });
  },

  onRemove(e) {
    if (this.data.submitting || this.data.submittedRecord || !this.data.accessAllowed) return;
    const id = e.currentTarget.dataset.id;
    return remote.removeAttachment(this, "attachments", id);
  },

  /* ---------- 校验 ---------- */
  validate() {
    const f = this.data.form;
    const errs = {};
    if (!f.collectedAt) errs.collectedAt = ERRORS.collectedAt;

    if (f.type === "propaganda") {
      const cat = (f.category === "__custom__" ? f.categoryCustom : f.category).trim();
      if (!cat) errs.category = ERRORS.category;
      if (!f.location.trim()) errs.location = ERRORS.location;
      // 反馈/填写模板已改为选填（示例放在取证点下方）
    } else if (f.type === "handling" || f.type === "violation") {
      if (!f.reportedFrom) errs.reportedFrom = ERRORS.reportedFrom;
      const rt = (f.reportType === "__custom__" ? f.reportTypeCustom : f.reportType).trim();
      if (!rt) errs.reportType = ERRORS.reportType;
      if (!f.appealNumber.trim()) errs.appealNumber = ERRORS.appealNumber;
      if (!f.reportProblem.trim()) errs.reportProblem = ERRORS.reportProblem;
      if (!f.evidencePoint.trim()) errs.evidencePoint = ERRORS.evidencePoint;
    }

    if (!this.data.attachments.length) errs.attachments = ERRORS.attachments;
    return errs;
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
    const errs = this.validate();
    if (Object.keys(errs).length) {
      this.setData({ errors: errs });
      const keys = [
        "type",
        "collectedAt",
        "category",
        "location",
        "feedback",
        "reportedFrom",
        "reportType",
        "appealNumber",
        "reportProblem",
        "evidencePoint",
        "attachments",
      ];
      const first = keys.find((k) => errs[k]);
      this.setData({ scrollInto: `f-${first}` });
      wx.showToast({ title: errs[first] || "请完善表单", icon: "none" });
      return;
    }
    this.setData({ submitting: true });
    try {
      const result = await remote.submitWithLoading(this, "evidence");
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
    local.clearDraft(this, "evidence");
    this.typeDrafts = {};
    this.setData({
      activeTypeLabel: "宣传取证",
      form: emptyForm(),
      counters: { feedback: 0, reportProblem: 0, evidencePoint: 0 },
      errors: {},
      attachments: [],
      scrollInto: "",
      submittedRecord: null,
      receipt: { visible: false, no: "", time: "" },
      reportTypeOptions: HANDLING_TYPES,
      clauses: RELATED_CLAUSES.map((t) => ({ text: t, checked: false })),
      clauseCount: 0,
      relatedClauseArr: [],
    });
  },
  onCloseReceipt() {
    this.setData({ "receipt.visible": false });
  },
});
