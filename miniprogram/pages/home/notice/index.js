const themeBehavior = require("../../../utils/ui/themeBehavior");
const noticeService = require("../../../utils/network/notice");

Page({
  behaviors: [themeBehavior],
  data: {
    notice: null,
    loading: true,
  },

  onLoad(options) {
    const { id } = options;
    if (id) {
      this.fetchNoticeDetail(id);
    } else {
      wx.showToast({ title: "参数错误", icon: "none" });
      setTimeout(() => wx.navigateBack(), 1500);
    }
  },

  fetchNoticeDetail(id) {
    this.setData({ loading: true });
    noticeService
      .getNoticeDetail(id)
      .then((data) => {
        this.setData({
          notice: {
            title: data.notice_title,
            time: this.formatTime(data.create_time),
            author: data.create_by || "管理员",
            content: data.notice_content,
            type: data.notice_type || "1",
            files: [], // 后端 API 暂时未提供附件信息
          },
          loading: false,
        });
      })
      .catch((err) => {
        console.error("Fetch notice detail failed:", err);
        this.setData({ loading: false });
        wx.showToast({ title: "获取详情失败", icon: "none" });
      });
  },

  // 辅助方法：格式化时间
  formatTime(timeStr) {
    if (!timeStr) return "";
    const date = new Date(
      timeStr.replace("T", " ").replace(/\.\d+/, "").replace(/-/g, "/"),
    );
    if (Number.isNaN(date.getTime())) return timeStr;

    const Y = date.getFullYear();
    const M = (date.getMonth() + 1).toString().padStart(2, "0");
    const D = date.getDate().toString().padStart(2, "0");
    const h = date.getHours().toString().padStart(2, "0");
    const m = date.getMinutes().toString().padStart(2, "0");

    return `${Y}-${M}-${D} ${h}:${m}`;
  },

  downloadFile(e) {
    const { url } = e.currentTarget.dataset;
    if (!url) return;
    wx.downloadFile({
      url,
      success: (res) => {
        const filePath = res.tempFilePath;
        wx.openDocument({
          filePath,
          success: () => {
            console.log("打开文档成功");
          },
        });
      },
    });
  },
});
