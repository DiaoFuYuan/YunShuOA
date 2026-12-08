const themeBehavior = require("../../../../utils/ui/themeBehavior");
const { request } = require("../../../../utils/network/request");
const auth = require("../../../../utils/session/auth");

const toFlag = (value) => Number(value) === 1;

const BGWH_CATEGORY_KEYWORD = "办公维护";

const matchesBgwhCategory = (item) => {
  const candidates = [
    item?.requirement_category,
    item?.workorder_category,
    item?.project_category,
    item?.main_requirement,
    item?.requirement_description,
  ];

  return candidates.some((value) =>
    String(value || "").includes(BGWH_CATEGORY_KEYWORD),
  );
};

const buildDetailText = (item) => {
  const lines = [];
  const pushLine = (label, value) => {
    const text = String(value || "").trim();
    if (!text) return;
    lines.push(`${label}：${text}`);
  };

  pushLine("申请人", item?.reporter_name);
  pushLine("区域", item?.city_district || item?.about_name);
  pushLine("类别", item?.requirement_category || item?.workorder_category);
  pushLine("时间", item?.record_date);
  pushLine("需求", item?.main_requirement);
  pushLine("描述", item?.requirement_description);
  pushLine("接单人", item?.support_staff_name);

  const content = lines.join("\n");
  if (content.length <= 900) return content;
  return `${content.slice(0, 900)}...`;
};

const normalizeServiceScore = (raw) => {
  if (raw === undefined || raw === null || raw === "") {
    return 0;
  }

  const candidate =
    typeof raw === "object"
      ? raw.score || raw.value || raw.rating || raw.label || raw.name || raw.text || ""
      : raw;
  const parsed = Number(String(candidate || "").trim());
  if (!Number.isFinite(parsed)) return 0;

  const score = Math.max(0, Math.min(10, parsed));
  return Math.round(score * 10) / 10;
};

Page({
  behaviors: [themeBehavior],

  data: {
    list: [],
    ratingStars: [1, 2, 3, 4, 5],
    regionOptions: [
      { label: "全部", value: "全部" },
      { label: "市公司", value: "市公司" },
      { label: "射洪", value: "射洪" },
      { label: "安居", value: "安居" },
      { label: "蓬溪", value: "蓬溪" },
      { label: "大英", value: "大英" },
      { label: "船山", value: "船山" },
    ],
    regionIndex: 0,
    regionPickerVisible: false,
    regionPickerValue: [],
    page: 1,
    pageSize: 15,
    hasMore: true,
    totalCount: 0,
    totalPages: 0,
    searchKeyword: "",
    loading: false,
    refreshing: false,
    activeTab: 0,
    selectedDate: "", // Added for date filtering from calendar
  },

  onLoad(options) {
    const activeTabParam = options?.tab ?? options?.activeTab;
    if (activeTabParam !== undefined && activeTabParam !== null) {
      if (activeTabParam === "广场") {
        this.setData({ activeTab: 0 });
      } else {
        const parsed = parseInt(activeTabParam, 10);
        if (!Number.isNaN(parsed)) this.setData({ activeTab: parsed });
      }
    }

    if (options?.selectedDate) {
      this.setData({ selectedDate: options.selectedDate });
    }

    if (auth.isLoggedIn()) this.fetchList(true);
  },

  onShow() {
    // 每次进入页面都刷新列表，确保数据与数据库同步
    if (auth.isLoggedIn()) this.fetchList(true);
    // 清除刷新标志
    wx.removeStorageSync("bgwh_need_refresh");
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: "/pages/app/index",
    });
  },

  applyFilters(items, activeTab, regionIndex) {
    const safeItems = Array.isArray(items) ? items : [];
    const { regionOptions, selectedDate } = this.data;
    const regionName = regionOptions?.[regionIndex]?.value || "全部";
    const keyword = String(this.data.searchKeyword || "")
      .trim()
      .toLowerCase();

    return safeItems.filter((item) => {
      // Date Filter from Calendar
      if (selectedDate) {
        const itemDate = String(item?.record_date || "");
        if (!itemDate.startsWith(selectedDate)) return false;
      }

      if (!matchesBgwhCategory(item)) return false;

      const isClosed = toFlag(item?.admin_confirmed);
      const isReceived = toFlag(item?.is_order_received);
      const isTimeout = toFlag(item?.is_timeout);

      if (activeTab === 1 && (isClosed || isReceived)) return false;
      if (activeTab === 2 && (isClosed || !isReceived)) return false;
      if (activeTab === 3 && !isClosed) return false;

      if (activeTab === 4 && !isTimeout) return false;

      const cityDistrict = `${item?.city_district || ""}`;
      const aboutName = `${item?.about_name || ""}`;
      const matchedRegion =
        regionName === "全部"
          ? true
          : cityDistrict.includes(regionName) || aboutName.includes(regionName);
      if (!matchedRegion) return false;

      if (!keyword) return true;

      const haystack = [
        item?.reporter_name,
        item?.city_district,
        item?.about_name,
        item?.main_requirement,
        item?.requirement_description,
        item?.requirement_category,
        item?.support_staff_name,
        item?.record_date,
      ]
        .map((v) => String(v || "").toLowerCase())
        .join(" ");
      return haystack.includes(keyword);
    });
  },

  getTabByItemStatus(item) {
    if (toFlag(item?.admin_confirmed)) return 3;
    if (toFlag(item?.is_timeout)) return 4;
    if (toFlag(item?.is_order_received)) return 2;
    return 1;
  },

  resetAndFetch(nextState) {
    const nextActiveTab = nextState?.activeTab ?? this.data.activeTab;
    const nextRegionIndex = nextState?.regionIndex ?? this.data.regionIndex;

    this.setData(
      {
        activeTab: nextActiveTab,
        regionIndex: nextRegionIndex,
        list: [],
        page: 1,
        hasMore: true,
        totalCount: 0,
        totalPages: 0,
      },
      () => {
        this.fetchList(true);
      },
    );
  },

  switchTab(activeTab) {
    const nextTab = Number(activeTab);
    if (Number.isNaN(nextTab) || nextTab === this.data.activeTab) return;
    this.resetAndFetch({ activeTab: nextTab });
  },

  onRegionPickerOpen() {
    const current =
      this.data.regionOptions?.[this.data.regionIndex]?.value || "";
    this.setData({
      regionPickerVisible: true,
      regionPickerValue: current ? [current] : [],
    });
  },

  onRegionPickerConfirm(e) {
    const value = e?.detail?.value?.[0];
    const nextIndex = this.data.regionOptions.findIndex(
      (opt) => opt?.value === value,
    );
    this.setData({ regionPickerVisible: false });
    if (nextIndex < 0 || nextIndex === this.data.regionIndex) return;
    this.resetAndFetch({ regionIndex: nextIndex });
  },

  onRegionPickerCancel() {
    this.setData({ regionPickerVisible: false });
  },

  /**
   * 获取列表数据
   * @param {boolean} reset 是否重置列表
   */
  async fetchList(reset = false) {
    if (this.data.loading) return;

    const { page, pageSize, activeTab, regionIndex } = this.data;
    const nextPage = reset ? 1 : page;

    this.setData({ loading: true });

    try {
      const allItems = await this.fetchAllItems(activeTab);

      // 按最新的支撑需求的提交时间进行排序，由近到远
      allItems.sort((a, b) => {
        const dateA = a.rawRecordDate || "";
        const dateB = b.rawRecordDate || "";
        if (dateA < dateB) return 1;
        if (dateA > dateB) return -1;
        return 0;
      });

      this.allItemsCache = allItems;

      const filteredAll = this.applyFilters(allItems, activeTab, regionIndex);
      this.filteredAllCache = filteredAll;

      const patch = this.computePagePatch(nextPage, filteredAll);
      this.setData({ ...patch, loading: false, refreshing: false });
    } catch (err) {
      console.error("[BGWH] 获取列表失败:", err);
      this.setData({ loading: false, refreshing: false });
      wx.showToast({ title: "加载失败", icon: "none" });
    }
  },

  async fetchAllItems(activeTab) {
    const batchSize = 50;
    const maxPages = 200;
    const baseParams = {
      page_size: batchSize,
    };

    if (activeTab === 1) {
      baseParams.is_order_received = 0;
    } else if (activeTab === 2) {
      baseParams.is_order_received = 1;
      baseParams.admin_confirmed = 0;
    } else if (activeTab === 3) {
      baseParams.admin_confirmed = 1;
    } else if (activeTab === 4) {
      baseParams.is_timeout = 1;
    } else if (activeTab === 5) {
      baseParams.my_order = 1;
    }

    const fetchPage = async (pageNo, acc) => {
      if (pageNo > maxPages) return acc;

      const res = await request({
        url: "/yw_dicts/",
        method: "GET",
        allowUnauth: true,
        data: {
          ...baseParams,
          page: pageNo,
        },
      });

      const rawPageList = res?.data?.items || res?.data || [];
      const normalizedPageList = Array.isArray(rawPageList)
        ? rawPageList.map((item) => ({
          ...item,
          rawRecordDate: item?.record_date || "",
          record_date: item?.record_date
            ? String(item.record_date).split("T")[0]
            : "",
          ...(() => {
            const rawEvaluation =
              item?.service_score ??
              item?.serviceScore ??
              item?.service_evaluation ??
              item?.serviceEvaluation ??
              item?.service_rating ??
              item?.serviceRating ??
              item?.serviceEvaluationScore;
            const score = normalizeServiceScore(rawEvaluation);
            return {
              serviceEvaluationScore: score,
              serviceEvaluationLabel: "",
            };
          })(),
        }))
        : [];

      const nextAcc = [...acc, ...normalizedPageList];
      if (normalizedPageList.length < batchSize) return nextAcc;
      return fetchPage(pageNo + 1, nextAcc);
    };

    return fetchPage(1, []);
  },

  /**
   * 上一页
   */
  onPrevPage() {
    if (this.data.page > 1 && !this.data.loading) {
      this.updatePage(this.data.page - 1);
    }
  },

  /**
   * 下页
   */
  onNextPage() {
    if (
      !this.data.loading &&
      this.data.totalPages > 0 &&
      this.data.page < this.data.totalPages
    ) {
      this.updatePage(this.data.page + 1);
    }
  },

  updatePage(nextPage) {
    const filteredAll = Array.isArray(this.filteredAllCache)
      ? this.filteredAllCache
      : [];
    this.setData(this.computePagePatch(nextPage, filteredAll));
  },

  computePagePatch(nextPage, filteredAll) {
    const listSource = Array.isArray(filteredAll) ? filteredAll : [];
    const { pageSize } = this.data;
    const totalCount = listSource.length;
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;
    const safePage =
      totalPages > 0 ? Math.min(Math.max(nextPage, 1), totalPages) : 1;
    const list =
      totalCount > 0
        ? listSource.slice((safePage - 1) * pageSize, safePage * pageSize)
        : [];
    const hasMore = totalPages > 0 ? safePage < totalPages : false;

    return {
      list,
      page: safePage,
      totalCount,
      totalPages,
      hasMore,
    };
  },

  onSearchInput(e) {
    const keyword = e?.detail?.value ?? "";
    this.setData({
      searchKeyword: keyword,
      selectedDate: "",
    }, () => {
      this.refreshSearch();
    });
  },

  onClearDateFilter() {
    this.setData({ selectedDate: "" }, () => {
      this.refreshSearch();
    });
  },

  onSearchConfirm() {
    this.refreshSearch();
  },

  onSearchClear() {
    this.setData({ searchKeyword: "" }, () => {
      this.refreshSearch();
    });
  },

  refreshSearch() {
    const allItems = Array.isArray(this.allItemsCache)
      ? this.allItemsCache
      : [];
    const filteredAll = this.applyFilters(
      allItems,
      this.data.activeTab,
      this.data.regionIndex,
    );
    this.filteredAllCache = filteredAll;
    this.setData(this.computePagePatch(1, filteredAll));
  },

  /**
   * 标签页切换
   */
  onTabChange(e) {
    let activeTab;
    if (e.detail && e.detail.value !== undefined) {
      // 兼容 t-tabs 事件
      activeTab = e.detail.value;
    } else if (e.currentTarget && e.currentTarget.dataset.value !== undefined) {
      // 兼容自定义 tabs 点击事件
      activeTab = e.currentTarget.dataset.value;
    }

    this.switchTab(activeTab);
  },

  onStatusTap(e) {
    const { item } = e.currentTarget.dataset;
    if (!item) return;
    const targetTab = this.getTabByItemStatus(item);
    this.switchTab(targetTab);
  },

  /**
   * 下拉刷新
   */
  onRefresh() {
    this.setData({ refreshing: true }, () => {
      this.fetchList(true);
    });
  },

  /**
   * 点击卡片查看详情
   */
  onCardTap(e) {
    if (!auth.isLoggedIn()) {
      auth.showLoginModal({
        content: "登录后才可查看详情，是否前往登录？",
      });
      return;
    }

    const item = e?.detail?.item || e?.currentTarget?.dataset?.item;
    if (!item) return;

    wx.showModal({
      title: "工单详情",
      content: buildDetailText(item) || "暂无可展示详情",
      showCancel: false,
      confirmText: "关闭",
    });
  },
});
