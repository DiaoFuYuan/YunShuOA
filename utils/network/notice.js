const { request } = require("./request");
const { isLoggedIn } = require("../session/auth");

/**
 * 通知公告逻辑控制工具类
 */
const noticeService = {
  /**
   * 获取所有启用的通知公告列表
   * @returns {Promise}
   */
  async getNoticeList() {
    if (!isLoggedIn()) return [];
    const res = await request({ url: "/notices/" });
    if (res.statusCode !== 200) throw new Error(res.data?.msg || "获取通知列表失败");
    return res.data || [];
  },

  /**
   * 获取单个通知公告的详细信息
   * @param {string|number} noticeId 通知公告 ID
   * @returns {Promise}
   */
  async getNoticeDetail(noticeId) {
    if (!isLoggedIn()) throw new Error("请先登录");
    const res = await request({ url: `/notices/${noticeId}` });
    if (res.statusCode !== 200) throw new Error(res.data?.msg || "获取通知详情失败");
    return res.data;
  },
};

module.exports = noticeService;
