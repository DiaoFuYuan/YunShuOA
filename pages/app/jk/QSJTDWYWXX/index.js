const auth = require("../../../../utils/session/auth");
const { request } = require("../../../../utils/network/request");
const themeBehavior = require("../../../../utils/ui/themeBehavior");

const PAGE_SIZE = 10;

// 业务指标字段与中文标签映射，仅展示非空非零项
const METRIC_FIELDS = [
  { key: "g_zhuanxian", label: "集团专线", icon: "share" },
  { key: "zhuanxian_weishi", label: "专线卫士", icon: "lock-on" },
  { key: "yidong_yun", label: "移动云", icon: "cloud" },
  { key: "dashuju_chanpin", label: "大数据产品", icon: "chart-bubble" },
  { key: "yun_mas", label: "云MAS", icon: "cloud-upload" },
  { key: "wulianwang_pb", label: "物联网PB", icon: "internet" },
  { key: "qianliyan", label: "千里眼", icon: "browse" },
  { key: "idc", label: "IDC", icon: "server" },
  { key: "g_5g_duomeiti", label: "5G多媒体", icon: "play-circle" },
  { key: "g_5g_zhuanwang", label: "5G专网", icon: "wifi" },
  { key: "cmiot", label: "CMIoT", icon: "link" },
  { key: "e_qi_zhuanwang", label: "e企专网", icon: "internet" },
  { key: "ict_5g", label: "ICT-5G", icon: "base-station" },
  { key: "ict_other", label: "ICT其他", icon: "app" },
  { key: "ict_yun", label: "ICT云", icon: "cloud" },
  { key: "idc_top55", label: "IDC Top55", icon: "server" },
  { key: "its", label: "ITS", icon: "control-platform" },
  { key: "mas_other", label: "MAS其他", icon: "mail" },
  { key: "volte_baomi", label: "VoLTE保密", icon: "lock-on" },
  { key: "v_net", label: "V网", icon: "earth" },
  { key: "duanhao_duancai", label: "短号短彩", icon: "call" },
  { key: "hangye_zhongduan", label: "行业终端", icon: "mobile" },
  { key: "he_duijiang", label: "和对讲", icon: "microphone-1" },
  { key: "he_jiaoyu", label: "和教育", icon: "education" },
  { key: "jituan_yinpin", label: "集团音频", icon: "sound" },
  { key: "lei_hangye_yy", label: "类行业应用", icon: "layers" },
  { key: "liangzi_tongxin", label: "量子通信", icon: "link" },
  { key: "liuliang_tongfu", label: "流量统付", icon: "chart" },
  { key: "qiye_shipin", label: "企业视频", icon: "video" },
  { key: "qingchun_ka", label: "青春卡", icon: "card" },
  { key: "wangluo_jiasu", label: "网络加速", icon: "rocket" },
  { key: "xinchuang_yun", label: "信创云", icon: "cloud" },
  { key: "yidong_crm", label: "移动CRM", icon: "usergroup" },
  { key: "yidong_bangong", label: "移动办公", icon: "desktop" },
  { key: "yun_bangong", label: "云办公", icon: "desktop" },
  { key: "yun_qixin", label: "云企信", icon: "chat" },
  { key: "yun_shixun", label: "云视讯", icon: "video-camera" },
  { key: "zhihui_aijia", label: "智慧爱家", icon: "home" },
  { key: "zhihui_shangwu", label: "智慧商务", icon: "shop" },
];

/**
 * 将原始行数据处理为前端可渲染的卡片数据
 * 仅保留非空非零的业务指标，减少无效渲染
 */
function normalizeRow(row, index) {
  const metrics = [];
  for (const field of METRIC_FIELDS) {
    const value = row[field.key];
    if (value !== null && value !== undefined && String(value) !== "0" && String(value) !== "0.0") {
      metrics.push({
        label: field.label,
        value: String(value),
        icon: field.icon,
        tipKey: `${index}-${metrics.length}`,
      });
    }
  }
  return {
    _index: index,
    _group_name: row.group_name || "--",
    _group_code: row.group_code || "--",
    _group_level: row.group_level || "",
    _user_district: row.user_district || "--",
    _user_name: row.user_name || "--",
    _user_phonenumber: row.user_phonenumber || "--",
    _total: row.total !== null && row.total !== undefined ? String(row.total) : "--",
    _metrics: metrics,
    _raw: row,
  };
}

function matchesKeyword(item, keyword) {
  if (!keyword) return true;
  const source = [
    item._group_name,
    item._group_code,
    item._group_level,
    item._user_district,
    item._user_name,
    item._user_phonenumber,
    item._total,
    ...item._metrics.map((metric) => `${metric.label}${metric.value}`),
  ]
    .join(" ")
    .toLowerCase();
  return source.includes(keyword.toLowerCase());
}

function parseAmount(value) {
  if (value === null || value === undefined || value === "") return 0;
  const normalized = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(normalized) ? normalized : 0;
}

function formatAmount(value) {
  const amount = Number(value) || 0;
  const fixed = amount.toFixed(2);
  return fixed.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function sumTotalAmount(list) {
  return list.reduce((sum, item) => sum + parseAmount(item._total), 0);
}

Page({
  behaviors: [themeBehavior],

  data: {
    loading: false,
    list: [],
    filteredList: [],
    pagedList: [],
    searchKeyword: "",
    searchHasValue: false,
    pageSize: PAGE_SIZE,
    currentPage: 1,
    totalPages: 1,
    hasPrevPage: false,
    hasNextPage: false,
    total: 0,
    summaryAmount: "0",
    filteredSummaryAmount: "0",
    activeMetricTipKey: "",
    error: false,
    errorMessage: "",
  },

  onLoad() {
    this.loadData();
  },

  handleBack() {
    wx.navigateBack();
  },

  onPullDownRefresh() {
    this.loadData().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  /**
   * 根据当前用户手机号获取集团业务全部数据
   */
  async loadData() {
    this.setData({ loading: true, error: false, errorMessage: "" });

    try {
      const userInfo = auth.getUserInfo();
      const phone = userInfo?.phonenumber || userInfo?.phone || userInfo?.phoneNumber || "";

      if (!phone) {
        this.setData({
          loading: false,
          error: true,
          errorMessage: "未获取到用户手机号，请确认已登录",
        });
        return;
      }

      const res = await request({
        url: "/jk_jkyw/",
        method: "GET",
        data: {
          user_phonenumber: phone,
          all_data: true,
        },
      });

      const responseData = res.data;
      const rawRows = responseData?.rows || [];
      const total = responseData?.total || rawRows.length;
      const list = rawRows.map((row, idx) => normalizeRow(row, idx));
      const filteredList = this.filterList(list, this.data.searchKeyword);
      const pagination = this.getPagination(filteredList, this.data.currentPage);
      const summaryAmount = formatAmount(sumTotalAmount(list));
      const filteredSummaryAmount = formatAmount(sumTotalAmount(filteredList));

      this.setData({
        loading: false,
        list,
        filteredList,
        ...pagination,
        total,
        summaryAmount,
        filteredSummaryAmount,
        activeMetricTipKey: "",
        error: list.length === 0,
        errorMessage: list.length === 0 ? "暂无数据" : "",
      });
    } catch (err) {
      console.error("获取集团业务数据失败", err);
      this.setData({
        loading: false,
        error: true,
        errorMessage: "获取数据失败，请下拉刷新重试",
      });
    }
  },

  filterList(list, keyword) {
    const trimmedKeyword = String(keyword || "").trim();
    if (!trimmedKeyword) return list;
    return list.filter((item) => matchesKeyword(item, trimmedKeyword));
  },

  getPagination(list, page) {
    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    const currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
    const start = (currentPage - 1) * PAGE_SIZE;
    return {
      currentPage,
      totalPages,
      pagedList: list.slice(start, start + PAGE_SIZE),
      hasPrevPage: currentPage > 1,
      hasNextPage: currentPage < totalPages,
    };
  },

  onSearchChange(e) {
    const searchKeyword = e.detail?.value || "";
    const trimmedKeyword = String(searchKeyword).trim();
    const filteredList = this.filterList(this.data.list, searchKeyword);
    this.setData({
      searchKeyword,
      searchHasValue: !!trimmedKeyword,
      filteredList,
      filteredSummaryAmount: formatAmount(sumTotalAmount(filteredList)),
      activeMetricTipKey: "",
      ...this.getPagination(filteredList, 1),
    });
  },

  onSearchCancel() {
    this.setData({
      searchKeyword: "",
      searchHasValue: false,
      filteredList: this.data.list,
      filteredSummaryAmount: formatAmount(sumTotalAmount(this.data.list)),
      activeMetricTipKey: "",
      ...this.getPagination(this.data.list, 1),
    });
  },

  onPagePrev() {
    if (!this.data.hasPrevPage) return;
    const pagination = this.getPagination(this.data.filteredList, this.data.currentPage - 1);
    this.setData({ ...pagination, activeMetricTipKey: "" });
  },

  onPageNext() {
    if (!this.data.hasNextPage) return;
    const pagination = this.getPagination(this.data.filteredList, this.data.currentPage + 1);
    this.setData({ ...pagination, activeMetricTipKey: "" });
  },

  onMetricTap(e) {
    const { tipKey } = e.currentTarget.dataset;
    this.setData({
      activeMetricTipKey: this.data.activeMetricTipKey === tipKey ? "" : tipKey,
    });
  },

  /**
   * 列表项点击（预留详情跳转）
   */
  onItemTap(e) {
    const { index } = e.currentTarget.dataset;
    const item = this.data.pagedList[index];
    if (!item) return;
    if (this.data.activeMetricTipKey) {
      this.setData({ activeMetricTipKey: "" });
    }
    console.log("点击记录:", item._group_name, item._raw);
  },
});
