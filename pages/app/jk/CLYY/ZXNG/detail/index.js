const themeBehavior = require("../../../../../../utils/ui/themeBehavior");
const { request } = require("../../../../../../utils/network/request");

const STATUS_META = {
  pending: { text: "未处理", cls: "pending" },
  signed: { text: "已续签", cls: "signed" },
  rejected: { text: "无法续签", cls: "rejected" },
};

Page({
  behaviors: [themeBehavior],

  data: {
    id: "",
    lineNumber: "",
    detail: null,
    renewalOptions: ["是", "否"],
    formData: {
      is_renewal: "否",
      situation_description: "",
    },
    submitting: false,
    readonly: false,
    statusText: "未处理",
    statusCls: "pending",
  },

  onLoad(options = {}) {
    const id = options.id ? decodeURIComponent(options.id) : "";
    const lineNumber = options.line_number ? decodeURIComponent(options.line_number) : "";
    this.setData({ id, lineNumber });
    this.loadFromEventChannel();
    this.loadFromStorage(id);
    if (lineNumber) {
      this.fetchDetailByLineNumber(lineNumber);
    }
  },

  loadFromEventChannel() {
    const channel = this.getOpenerEventChannel ? this.getOpenerEventChannel() : null;
    if (!channel || !channel.on) return;
    channel.on("zxngItem", (item) => {
      this.applyDetail(item);
    });
  },

  loadFromStorage(id) {
    const cached = wx.getStorageSync("zxng_detail_item");
    if (!cached) return;
    if (id && String(cached.id) !== String(id)) return;
    this.applyDetail(cached);
  },

  normalizeStatus(row) {
    const renewal = (row?.is_renewal || "").toString().trim();
    const situation = (row?.situation_description || "").toString().trim();
    if (renewal === "是" || renewal === "true" || renewal === "1") {
      return "signed";
    }
    if (renewal && renewal !== "是" && situation) {
      return "rejected";
    }
    return "pending";
  },

  applyDetail(item) {
    if (!item) return;
    const isRenewal = item.is_renewal === "是" ? "是" : "否";
    const status = item.status || this.normalizeStatus(item);
    const meta = STATUS_META[status] || STATUS_META.pending;
    this.setData({
      lineNumber: item.line_number || this.data.lineNumber,
      detail: item,
      formData: {
        is_renewal: isRenewal,
        situation_description: item.situation_description || "",
      },
      readonly: false,
      statusText: item.statusText || meta.text,
      statusCls: item.statusCls || meta.cls,
    });
  },

  async fetchDetailByLineNumber(lineNumber) {
    try {
      const res = await request({
        url: "/jk_zxng/",
        method: "GET",
        data: {
          keyword: lineNumber,
          page_num: 1,
          page_size: 10,
        },
      });
      let rows = [];
      if (Array.isArray(res?.rows)) {
        rows = res.rows;
      } else if (Array.isArray(res?.data?.rows)) {
        rows = res.data.rows;
      } else if (Array.isArray(res?.data)) {
        rows = res.data;
      }
      const matched = rows.find((row) => String(row.line_number || "") === String(lineNumber));
      if (!matched) return;
      this.applyDetail(matched);
      wx.setStorageSync("zxng_detail_item", matched);
    } catch (err) {
      console.error("[ZXNG] 按专线号码获取详情失败:", err);
    }
  },

  onRenewalTap(e) {
    const value = e.currentTarget.dataset.value;
    if (!value) return;
    this.setData({
      "formData.is_renewal": value,
    });
  },

  onSituationInput(e) {
    this.setData({
      "formData.situation_description": e.detail.value,
    });
  },

  async onSubmit() {
    const { detail, formData } = this.data;
    const id = detail?.id || this.data.id;
    if (!id) {
      wx.showToast({ title: "缺少专线ID", icon: "none" });
      return;
    }

    const payload = {
      is_renewal: formData.is_renewal,
      situation_description: String(formData.situation_description || "").trim(),
    };

    if (payload.is_renewal === "否" && !payload.situation_description) {
      wx.showToast({ title: "请填写情况说明", icon: "none" });
      return;
    }

    this.setData({ submitting: true });
    wx.showLoading({ title: "提交中..." });

    try {
      let res = await request({
        url: `/jk_zxng/${encodeURIComponent(id)}`,
        method: "PUT",
        data: payload,
      });

      // 尝试备用端点
      if (res?.statusCode === 404 || res?.statusCode === 405) {
        res = await request({
          url: "/jk_zxng/",
          method: "PUT",
          data: { id, ...payload },
        });
      }

      // 检查响应是否为成功状态
      if (res && (res.statusCode === 200 || res.statusCode === 201 || res.statusCode === 204)) {
        const savedDetail = {
          ...detail,
          ...payload,
        };
        this.applyDetail(savedDetail);
        wx.setStorageSync("zxng_detail_item", savedDetail);

        // 通知列表页刷新
        const pages = getCurrentPages();
        const prevPage = pages[pages.length - 2];
        if (prevPage && prevPage.fetchList) {
          prevPage.fetchList();
        }

        wx.hideLoading();
        wx.showToast({ title: "提交成功", icon: "success", duration: 1500 });
        setTimeout(() => {
          wx.navigateBack();
        }, 1500);
      } else {
        wx.hideLoading();
        const errMsg =
          (res?.data?.detail) ||
          (res?.data?.message) ||
          `服务器返回异常(${res?.statusCode || "未知"})`;
        wx.showToast({ title: errMsg, icon: "none", duration: 2500 });
      }
    } catch (err) {
      wx.hideLoading();
      console.error("[ZXNG] 提交续签信息失败:", err);
      wx.showToast({ title: "提交失败，请稍后重试", icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.navigateTo({ url: "/pages/app/jk/CLYY/ZXNG/index" });
  },
});
