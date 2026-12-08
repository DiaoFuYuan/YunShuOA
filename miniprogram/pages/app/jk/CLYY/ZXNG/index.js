const auth = require("../../../../../utils/session/auth");
const { request } = require("../../../../../utils/network/request");
const themeBehavior = require("../../../../../utils/ui/themeBehavior");

/**
 * 集客专线纳管（jk_zxng）
 *
 * 接口：GET /jk_zxng/
 *   - 鉴权：Authorization: Bearer <token>（request.js 自动携带）
 *   - 加密传输：参与全局 AES 加密（request.js 自动包装）
 *   - 分页：page_num / page_size
 *   - 查询参数：keyword / district / customer_manager / group_code / group_name /
 *              line_type / line_open_year / line_open_month
 *
 * 响应结构：{ rows: [...], total, page_num, page_size }
 *
 * 字段（见接口文档 JkZxng 数据模型）：
 *   district / customer_manager / account_person_name / account_person_contact /
 *   group_code / group_name / line_number / line_type / tariff_name /
 *   is_annual_package / line_open_year / line_open_month / tariff_amount /
 *   is_renewal / situation_description
 *
 * ----------------------------------------------------------------
 * 状态判定规则（前端 normalizeStatus 派生，接口本身不返回 status 字段）：
 *   - pending  未处理：is_renewal 为空/否 且 situation_description 为空
 *   - signed   已续签：is_renewal = "是"
 *   - rejected 无法续签：is_renewal 有值（非"是"）且 situation_description 非空
 * ----------------------------------------------------------------
 *
 * 前端按当前登录手机号与 account_person_contact 过滤当前用户专线。
 * 为兼顾分页，默认一次性拉取较大 page_size（FETCH_SIZE）。
 */
const USE_MOCK = false;
const FETCH_SIZE = 100; // 一次性拉取较大条数，前端做手机号过滤
const normalizePhone = (value) => String(value || "").replace(/\D/g, "");

/** 状态元数据：tab 过滤值、文案、徽章样式类名 */
const STATUS_META = {
  pending: { text: "未处理", cls: "pending" },
  signed: { text: "已续签", cls: "signed" },
  rejected: { text: "无法续签", cls: "rejected" },
};

/** 顶部状态 Tab */
const FILTER_TABS = [
  { value: "all", label: "全部", count: 0 },
  { value: "pending", label: "未处理", count: 0 },
  { value: "signed", label: "已续签", count: 0 },
  { value: "rejected", label: "无法续签", count: 0 },
];

/**
 * Mock 数据：仅用于无后端环境联调。字段名与真实接口一致。
 */
const MOCK_ROWS = [
  {
    id: 1,
    district: "船山区",
    customer_manager: "张三",
    account_person_name: "李四",
    account_person_contact: "13800000000",
    group_code: "G001",
    group_name: "遂宁市某科技有限公司",
    line_number: "ZX-001",
    line_type: "云专线",
    tariff_name: "标准资费",
    is_annual_package: "是",
    line_open_year: 2025,
    line_open_month: 6,
    tariff_amount: 12000.0,
    is_renewal: "否",
    situation_description: "",
  },
  {
    id: 2,
    district: "安居区",
    customer_manager: "张三",
    account_person_name: "李四",
    account_person_contact: "13800000000",
    group_code: "G002",
    group_name: "遂宁市XX实业有限公司",
    line_number: "ZX-002",
    line_type: "数据专线",
    tariff_name: "互联网专线200M",
    is_annual_package: "是",
    line_open_year: 2024,
    line_open_month: 3,
    tariff_amount: 31680.0,
    is_renewal: "是",
    situation_description: "",
  },
  {
    id: 3,
    district: "船山区",
    customer_manager: "张三",
    account_person_name: "李四",
    account_person_contact: "13800000000",
    group_code: "G003",
    group_name: "船山区政务服务中心",
    line_number: "ZX-003",
    line_type: "数据专线",
    tariff_name: "数字数据专线50M",
    is_annual_package: "是",
    line_open_year: 2025,
    line_open_month: 6,
    tariff_amount: 11760.0,
    is_renewal: "否",
    situation_description: "客户已转网，无法续签",
  },
];

Page({
  behaviors: [themeBehavior],

  data: {
    // 当前登录用户手机号（前端过滤用）
    phone: "",
    // 顶部 Tab
    filterTabs: FILTER_TABS,
    activeFilter: "all",
    // 搜索关键字（提交给后端 keyword 参数）
    keyword: "",
    // 后端返回的原始行
    rows: [],
    // 经状态派生后的列表（卡片渲染源）
    list: [],
    // 分页信息
    total: 0,
    // 加载态
    loading: false,
    // 头部高度
    statusBarHeight: 20,
    navBarHeight: 44,
    headerTotalHeight: 64,
  },

  onLoad() {
    this.calcHeaderHeight();
    this.initUserInfo();
    this.fetchList();
  },

  /**
   * 计算自定义导航栏高度
   */
  calcHeaderHeight() {
    try {
      const systemInfo = wx.getSystemInfoSync();
      const menuButtonInfo = wx.getMenuButtonBoundingClientRect
        ? wx.getMenuButtonBoundingClientRect()
        : null;
      const statusBarHeight = systemInfo.statusBarHeight || 20;
      const navBarHeight = menuButtonInfo
        ? (menuButtonInfo.top - statusBarHeight) * 2 + menuButtonInfo.height
        : 44;
      this.setData({
        statusBarHeight,
        navBarHeight,
        headerTotalHeight: statusBarHeight + navBarHeight,
      });
    } catch (e) {
      String(e);
    }
  },

  /**
   * 读取当前登录用户手机号（用于前端过滤）
   */
  initUserInfo() {
    const userInfo = auth.getUserInfo() || {};
    const phone = userInfo.phonenumber || userInfo.phone || userInfo.phoneNumber || "";
    this.setData({ phone });
  },

  /**
   * 返回上一页
   */
  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  /**
   * 根据接口字段派生纳管状态
   * @param {object} row jk_zxng 行
   * @returns {string} pending | signed | rejected
   */
  normalizeStatus(row) {
    const renewal = (row.is_renewal || "").toString().trim();
    const situation = (row.situation_description || "").toString().trim();
    // 已续签
    if (renewal === "是" || renewal === "true" || renewal === "1") {
      return "signed";
    }
    // 无法续签：is_renewal 有值（非"是"）且情况说明非空
    if (renewal && renewal !== "是" && situation) {
      return "rejected";
    }
    // 其余均视为未处理
    return "pending";
  },

  /**
   * 获取专线纳管列表
   */
  async fetchList() {
    const { keyword } = this.data;
    this.setData({ loading: true });
    try {
      let rows;
      if (USE_MOCK) {
        await new Promise((resolve) => {
          setTimeout(resolve, 200);
        });
        rows = MOCK_ROWS;
      } else {
        rows = await this.fetchAllRows(keyword, { phone: this.data.phone });
      }
      this.applyRows(rows);
    } catch (err) {
      console.error("[ZXNG] 获取专线纳管列表失败:", err);
      this.applyRows([]);
      wx.showToast({ title: "加载失败，请稍后重试", icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  async fetchAllRows(keyword, options = {}) {
    const { phone } = options;
    const allRows = [];
    let pageNum = 1;
    let total = 0;

    do {
      // 分页依赖上一页返回的累计数量，必须顺序请求。
      // eslint-disable-next-line no-await-in-loop
      const res = await request({
        url: "/jk_zxng/",
        method: "GET",
        data: {
          keyword: keyword || undefined,
          account_person_contact: phone || undefined,
          page_num: pageNum,
          page_size: FETCH_SIZE,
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

      total = Number(res?.total ?? res?.data?.total ?? rows.length);
      allRows.push(...rows);

      if (!rows.length) break;
      pageNum += 1;
    } while (allRows.length < total);

    this.setData({ total: total || allRows.length });
    return allRows;
  },

  /**
   * 写入原始行，并派生状态后渲染
   */
  applyRows(rawRows) {
    const currentPhone = normalizePhone(this.data.phone);
    const safeRows = Array.isArray(rawRows) ? rawRows : [];
    const mine = currentPhone
      ? safeRows.filter((row) => {
        const contactPhone = normalizePhone(row.account_person_contact);
        return contactPhone === currentPhone;
      })
      : safeRows;

    // 派生状态文案/样式
    const normalized = mine.map((row) => {
      const status = this.normalizeStatus(row);
      const meta = STATUS_META[status] || {};
      return {
        ...row,
        status,
        statusText: meta.text || "未处理",
        statusCls: meta.cls || "pending",
      };
    });

    this.setData(
      {
        rows: normalized,
        filterTabs: this.buildFilterTabs(normalized),
      },
      () => this.applyFilter(),
    );
  },

  buildFilterTabs(rows) {
    const counts = {
      all: rows.length,
      pending: 0,
      signed: 0,
      rejected: 0,
    };
    rows.forEach((row) => {
      if (counts[row.status] == null) return;
      counts[row.status] += 1;
    });
    return FILTER_TABS.map((tab) => ({
      ...tab,
      count: counts[tab.value] || 0,
    }));
  },

  /**
   * 应用状态 Tab 过滤（keyword 已在请求时提交后端，这里仅做状态过滤）
   */
  applyFilter() {
    const { rows, activeFilter } = this.data;
    const filtered =
      activeFilter === "all" ? rows : rows.filter((item) => item.status === activeFilter);
    this.setData({ list: filtered });
  },

  /**
   * 下拉刷新
   */
  async onPullDownRefresh() {
    await this.fetchList();
    wx.stopPullDownRefresh();
  },

  /**
   * 切换状态 Tab
   */
  onFilterChange(e) {
    const { filter } = e.currentTarget.dataset;
    this.setData({ activeFilter: filter }, () => this.applyFilter());
  },

  /**
   * 搜索框输入（本地缓存关键字，300ms 防抖后自动搜索）
   */
  onSearchInput(e) {
    this.setData({ keyword: e.detail.value });
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.fetchList();
    }, 300);
  },

  /**
   * 点击搜索 / 回车：提交关键字给后端重新拉取
   */
  onSearchConfirm() {
    this.fetchList();
  },

  /**
   * 清除搜索关键字
   */
  onSearchClear() {
    this.setData({ keyword: "" }, () => this.fetchList());
  },

  /**
   * 点击列表项 —— 进入详情页
   */
  onItemTap(e) {
    const { id } = e.currentTarget.dataset;
    const item = this.data.list.find((it) => it.id === id);
    if (!item) return;
    const lineNumber = item.line_number || "";
    wx.setStorageSync("zxng_detail_item", item);
    wx.navigateTo({
      url: `/pages/app/jk/CLYY/ZXNG/detail/index?id=${encodeURIComponent(id)}&line_number=${encodeURIComponent(lineNumber)}`,
      success(res) {
        res.eventChannel.emit("zxngItem", item);
      },
    });
  },

  /**
   * 阻止事件冒泡
   */
  stopPropagation() {},
});
