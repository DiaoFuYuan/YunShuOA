const themeBehavior = require("../../../utils/ui/themeBehavior");
const auth = require("../../../utils/session/auth");
const noticeService = require("../../../utils/network/notice");

Page({
  behaviors: [themeBehavior],
  data: {
    notices: [],
    loading: true,
  },

  onLoad() {
    this.fetchNotices();
  },

  fetchNotices() {
    this.setData({ loading: true });
    noticeService
      .getNoticeList()
      .then((list) => {
        // 获取启用的通知公告并排序
        const notices = list
          .filter((item) => item.status === "0")
          .map((item) => ({
            id: item.notice_id,
            title: item.notice_title,
            desc: this.extractTextFromHtml(item.notice_content),
            time: this.formatTime(item.create_time),
            author: item.create_by || "管理员",
            isNew: this.checkIsNew(item.create_time),
            type: item.notice_type || "1", // 1: 通知, 2: 公告
          }))
          .sort(
            (a, b) =>
              new Date(b.time.replace(/-/g, "/")) -
              new Date(a.time.replace(/-/g, "/")),
          );

        this.setData({
          notices,
          loading: false,
        });
      })
      .catch((err) => {
        console.error("Fetch notice list failed:", err);
        this.setData({ loading: false });
        wx.showToast({ title: "获取列表失败", icon: "none" });
      });
  },

  // 辅助方法：格式化时间
  formatTime(timeStr) {
    if (!timeStr) return "";
    // 处理 ISO 格式或其他格式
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

  // 辅助方法：从 HTML 字符串中提取纯文本摘要
  extractTextFromHtml(html) {
    if (!html) return "";
    // 移除 HTML 标签，替换实体字符
    const text = html
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .trim();
    return text.substring(0, 60) + (text.length > 60 ? "..." : "");
  },

  // 辅助方法：判断是否为新通知（3天内）
  checkIsNew(timeStr) {
    if (!timeStr) return false;
    const createTime = new Date(timeStr.replace(/-/g, "/")).getTime();
    const now = new Date().getTime();
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    return now - createTime < threeDaysMs;
  },

  goToDetail(e) {
    const { id } = e.currentTarget.dataset;
    wx.navigateTo({
      url: `/pages/home/notice/index?id=${id}`,
    });
  },
});
