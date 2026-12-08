const themeBehavior = require("../../../../../utils/ui/themeBehavior");
const { request } = require("../../../../../utils/network/request");
const auth = require("../../../../../utils/session/auth");

const toFlag = (value) => Number(value) === 1;

const normalizeDateString = (value) => {
  if (!value) return "";
  const str = String(value).trim().replace(/\//g, "-");
  const byT = str.includes("T") ? str.split("T")[0] : str;
  const bySpace = byT.includes(" ") ? byT.split(" ")[0] : byT;
  return bySpace.length > 10 ? bySpace.slice(0, 10) : bySpace;
};

const getAssessmentClass = (value) => {
  const assessment = String(value || "").trim();
  if (!assessment) return "assessment-badge--unknown";
  if (/重大|特大|极高|高风险/.test(assessment)) {
    return "assessment-badge--high";
  }
  if (/较高|中高|中风险|一般风险/.test(assessment)) {
    return "assessment-badge--medium";
  }
  if (/低风险|较低/.test(assessment)) {
    return "assessment-badge--low";
  }
  return "assessment-badge--unknown";
};

const getHazardCategoryClass = (value) => {
  const category = String(value || "").trim();
  if (!category) return "hazard-category--unknown";
  if (/传输/.test(category)) return "hazard-category--green";
  if (/无线|接入/.test(category)) return "hazard-category--blue";
  if (/核心|数据|云网/.test(category)) return "hazard-category--purple";
  if (/动力|电源|设备/.test(category)) return "hazard-category--orange";
  if (/外力|施工|安全/.test(category)) return "hazard-category--red";
  if (/客户|专线/.test(category)) return "hazard-category--cyan";

  const palette = ["green", "blue", "purple", "orange", "red", "cyan"];
  const hash = Array.from(category).reduce(
    (total, char) => total + char.charCodeAt(0),
    0,
  );
  return `hazard-category--${palette[hash % palette.length]}`;
};

const normalizeYhzzItem = (item = {}) => {
  const createdDate = normalizeDateString(item.created_at);
  const updatedDate = normalizeDateString(item.updated_at);
  const resolutionDate = normalizeDateString(item.resolution_time);
  const isResolved = toFlag(item.is_resolved) ? 1 : 0;
  const hasReceiver = Boolean(String(item.hazard_receiver || "").trim());

  return {
    ...item,
    rawRecordDate: item.created_at || item.updated_at || item.resolution_time || "",
    record_date: createdDate || updatedDate || resolutionDate,
    reporter_name: item.submitter_name || "",
    reporter_phone: item.submitter_contact || "",
    city_district: item.submitter_grid || "",
    about_name: item.customer_name || "",
    main_requirement: item.hazard_location || item.hazard_cause || "",
    requirement_description: item.hazard_cause || "",
    requirement_category:
      item.hazard_big_category ||
      item.hazard_category_1 ||
      item.dedicated_line_category ||
      "",
    support_staff_name: item.hazard_receiver || "",
    support_time: resolutionDate,
    resolution_progress: item.proposed_solution || item.resolution_method || "",
    is_order_received: hasReceiver ? 1 : 0,
    admin_confirmed: isResolved,
    is_timeout: 0,
    assessment_class: getAssessmentClass(item.hazard_assessment),
    hazard_category_class: getHazardCategoryClass(item.hazard_big_category),
    serviceEvaluationScore: 0,
    serviceEvaluationLabel: "",
  };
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
    wx.removeStorageSync("yhzz_store_need_refresh");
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

      const isClosed = toFlag(item?.admin_confirmed);
      const isReceived = toFlag(item?.is_order_received);
      const isTimeout = toFlag(item?.is_timeout);

      if (activeTab === 1 && (isClosed || isReceived)) return false;
      if (activeTab === 2 && (isClosed || !isReceived)) return false;
      if (activeTab === 3 && !isClosed) return false;

      if (activeTab === 4 && !isTimeout) return false;

      if (activeTab === 5) {
        const userInfo = auth.getUserInfo();
        const myName =
          userInfo?.real_name ||
          userInfo?.nick_name ||
          userInfo?.user_name ||
          userInfo?.nickname ||
          "";

        if (!myName) return false;

        const reporterName = `${item?.reporter_name || ""}`;
        const supportName = `${item?.support_staff_name || ""}`;

        // 只有填报人姓名或支撑人员姓名包含当前登录用户姓名时才显示
        const isRelated =
          reporterName.includes(myName) || supportName.includes(myName);

        if (!isRelated) return false;
      }

      const cityDistrict = `${item?.city_district || ""}`;
      const aboutName = `${item?.about_name || ""}`;
      const matchedRegion =
        regionName === "全部"
          ? true
          : cityDistrict.includes(regionName) || aboutName.includes(regionName);
      if (!matchedRegion) return false;

      if (!keyword) return true;

      const haystack = [
        item?.submitter_name,
        item?.submitter_grid,
        item?.submitter_contact,
        item?.customer_name,
        item?.dedicated_line_id,
        item?.dedicated_line_category,
        item?.hazard_location,
        item?.hazard_big_category,
        item?.hazard_category_1,
        item?.hazard_category_2,
        item?.hazard_category_3,
        item?.hazard_category_4,
        item?.hazard_cause,
        item?.hazard_assessment,
        item?.proposed_solution,
        item?.hazard_receiver,
        item?.hazard_receiver_contact,
        item?.resolution_method,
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
      console.error("[YHZZ_store] 获取列表失败:", err);
      this.setData({ loading: false, refreshing: false });
      wx.showToast({ title: "加载失败", icon: "none" });
    }
  },

  async fetchAllItems(activeTab) {
    const batchSize = 50;
    const maxPages = 200;

    const fetchPage = async (pageNo, acc) => {
      if (pageNo > maxPages) return acc;

      const res = await request({
        url: "/yw_yhzz/",
        method: "GET",
        data: {
          skip: (pageNo - 1) * batchSize,
          limit: batchSize,
        },
      });

      const rawPageList = res?.data?.items || res?.data || [];
      const normalizedPageList = Array.isArray(rawPageList)
        ? rawPageList.map(normalizeYhzzItem)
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
      selectedDate: "" // Clear date filter when searching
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
  async onCreateOrder() {
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录后才可新建隐患工单，是否前往登录？",
      });
      return;
    }
    wx.navigateTo({
      url: "/pages/app/yw/YHZZ/YHZZ_new/index",
      fail: () => wx.showToast({ title: "页面跳转失败", icon: "none" }),
    });
  },

  onCardTap(e) {
    if (!auth.isLoggedIn()) {
      auth.showLoginModal({
        content: "登录后才可查看详情，是否前往登录？",
      });
      return;
    }

    const item = e?.detail?.item || e?.currentTarget?.dataset?.item;
    if (!item) return;
    const id =
      item?.id || item?.yhzz_id || "";
    wx.navigateTo({
      url: `/pages/app/yw/YHZZ/YHZZ_store_detail/index?id=${encodeURIComponent(
        String(id || ""),
      )}`,
      success: (res) => {
        res.eventChannel.emit("yhzzStoreItem", { item });
      },
      fail: () => {
        wx.showToast({ title: "页面跳转失败", icon: "none" });
      },
    });
  },
});
