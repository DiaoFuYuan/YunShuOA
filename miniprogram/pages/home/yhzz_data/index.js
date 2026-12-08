const { request } = require("../../../utils/network/request");
const auth = require("../../../utils/session/auth");

const PAGE_SIZE = 50;
const MAX_PAGES = 200;
const AUTO_REFRESH_INTERVAL = 60 * 1000;

const REGION_CARDS = [
  {
    key: "市公司",
    name: "云网支撑中心",
    bgClass: "region-bg-0",
    icon: "/static/heroicons/24/outline/building-office-2-4080ff.svg",
  },
  {
    key: "船山",
    name: "船山分公司",
    bgClass: "region-bg-1",
    icon: "/static/heroicons/24/outline/map-pin-ff9500.svg",
  },
  {
    key: "安居",
    name: "安居分公司",
    bgClass: "region-bg-2",
    icon: "/static/heroicons/24/outline/building-storefront-10b981.svg",
  },
  {
    key: "射洪",
    name: "射洪分公司",
    bgClass: "region-bg-5",
    icon: "/static/heroicons/24/outline/user-group-f43f5e.svg",
  },
  {
    key: "大英",
    name: "大英分公司",
    bgClass: "region-bg-3",
    icon: "/static/heroicons/24/outline/identification-8b5cf6.svg",
  },
  {
    key: "蓬溪",
    name: "蓬溪分公司",
    bgClass: "region-bg-4",
    icon: "/static/heroicons/24/outline/briefcase-06b6d4.svg",
  },
];

const CATEGORY_KEYS = ["standard", "it", "ct", "ict"];

const toFlag = (value) => Number(value) === 1;

const normalizeDateString = (value) => {
  if (!value) return "";
  const text = String(value).trim().replace(/\//g, "-");
  const datePart = text.split("T")[0].split(" ")[0];
  return datePart.length > 10 ? datePart.slice(0, 10) : datePart;
};

const getStatusKey = (isClosed, isReceived) => {
  if (isClosed) return "closed";
  if (isReceived) return "processing";
  return "pending";
};

const pickRegionKey = (item) => {
  const source = `${item.submitter_grid || ""} ${item.customer_name || ""}`;
  const matched = REGION_CARDS.find((region) => source.includes(region.key));
  return matched?.key || "";
};

const getCategoryKey = (item) => {
  const category = String(item.hazard_category_1 || "").trim();
  if (category.includes("连接件") || category.includes("联接端口")) {
    return "standard";
  }
  if (category.includes("光缆")) return "it";
  if (category.includes("客户端") || category.includes("传输设备")) {
    return "ct";
  }
  return "ict";
};

const isHighRisk = (value) => /高风险|重大|特大|极高/.test(String(value || ""));

const normalizeYhzzItem = (item = {}) => {
  const isClosed = toFlag(item.is_resolved);
  const receiver = String(item.hazard_receiver || "").trim();
  const isReceived = Boolean(receiver);

  return {
    ...item,
    recordDate:
      normalizeDateString(item.created_at) ||
      normalizeDateString(item.updated_at) ||
      normalizeDateString(item.resolution_time),
    isClosed,
    isReceived,
    statusKey: getStatusKey(isClosed, isReceived),
    regionKey: pickRegionKey(item),
    categoryKey: getCategoryKey(item),
    receiver,
    highRisk: isHighRisk(item.hazard_assessment),
  };
};

const getRateClass = (rate) => {
  if (!Number.isFinite(rate)) return "rate-na";
  if (rate >= 90) return "rate-high";
  if (rate >= 70) return "rate-good";
  if (rate >= 50) return "rate-mid";
  return "rate-low";
};

Page({
  data: {
    navBarHeight: 0,
    total: 0,
    accepted: 0,
    unaccepted: 0,
    closed: 0,
    acceptedPercentage: 0,
    unacceptedPercentage: 0,
    closedPercentage: 0,
    pieStop1: 0,
    pieStop2: 0,
    regionCards: REGION_CARDS.map((item) => ({ ...item, count: 0 })),
    regionStats: [],
    regionCategoryStats: [],
    filterStartDate: "",
    filterEndDate: "",
    currentYear: 0,
    currentMonth: 0,
    currentMonthStr: "",
    weekDays: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
    calendarDays: [],
    dailyStats: {},
    initialYear: 0,
    initialMonth: 0,
    tabs: [
      { key: "table", title: "整治罗盘", icon: "chart-pie" },
      { key: "calendar", title: "隐患台历", icon: "calendar" },
      { key: "ranking", title: "整治人员排名", icon: "user-circle" },
    ],
    currentTab: 0,
    personStats: [],
  },

  onLoad() {
    this.allItems = [];
    this.initCalendar();
  },

  onShow() {
    if (!auth.isLoggedIn()) {
      if (!this.loginPrompted) {
        this.loginPrompted = true;
        auth.showLoginModal({
          content: "登录后才可查看隐患整治分析，是否前往登录？",
        });
      }
      return;
    }

    this.loginPrompted = false;
    this.fetchData();
    this.startAutoRefresh();
  },

  onHide() {
    this.clearAutoRefresh();
  },

  onUnload() {
    this.clearAutoRefresh();
  },

  onPullDownRefresh() {
    this.fetchData(true);
  },

  onTabChange(event) {
    const index = Number(event.currentTarget.dataset.index || 0);
    this.setData({ currentTab: index });
  },

  onStatClick(event) {
    const tab = Number(event.currentTarget.dataset.tab || 0);
    wx.navigateTo({
      url: `/pages/app/yw/YHZZ/YHZZ_store/index?tab=${tab}`,
    });
  },

  onStartDateChange(event) {
    this.setData({ filterStartDate: event.detail.value }, () => {
      this.applyDateFilter();
    });
  },

  onEndDateChange(event) {
    this.setData({ filterEndDate: event.detail.value }, () => {
      this.applyDateFilter();
    });
  },

  onResetDateFilter() {
    this.setData({ filterStartDate: "", filterEndDate: "" }, () => {
      this.applyDateFilter();
    });
  },

  startAutoRefresh() {
    this.clearAutoRefresh();
    this.refreshTimer = setInterval(() => {
      if (auth.isLoggedIn()) this.fetchData(false, true);
    }, AUTO_REFRESH_INTERVAL);
  },

  clearAutoRefresh() {
    if (!this.refreshTimer) return;
    clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  },

  initCalendar() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    this.setData({ initialYear: year, initialMonth: month });
    this.generateCalendar(year, month);
  },

  handlePrevMonth() {
    const { currentYear, currentMonth, initialYear, initialMonth } = this.data;
    let nextMonth = currentMonth - 1;
    let nextYear = currentYear;

    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    }

    const earliestMonth = new Date(initialYear, initialMonth - 11, 1);
    const targetMonth = new Date(nextYear, nextMonth - 1, 1);
    if (targetMonth < earliestMonth) {
      wx.showToast({ title: "最多只能查看一年前的日历", icon: "none" });
      return;
    }
    this.generateCalendar(nextYear, nextMonth - 1);
  },

  handleNextMonth() {
    const { currentYear, currentMonth, initialYear, initialMonth } = this.data;
    let nextMonth = currentMonth + 1;
    let nextYear = currentYear;

    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }

    const latestMonth = new Date(initialYear, initialMonth, 1);
    const targetMonth = new Date(nextYear, nextMonth - 1, 1);
    if (targetMonth > latestMonth) {
      wx.showToast({ title: "不能查看未来的日历", icon: "none" });
      return;
    }
    this.generateCalendar(nextYear, nextMonth - 1);
  },

  generateCalendar(year, month) {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();
    const calendarDays = [];

    for (let index = 0; index < firstDay.getDay(); index += 1) {
      calendarDays.push({
        key: `empty-${index}`,
        day: "",
        count: 0,
        heatLevel: 0,
        empty: true,
        isToday: false,
      });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(
        day,
      ).padStart(2, "0")}`;
      const count = Number(this.data.dailyStats[dateKey]) || 0;
      let heatLevel = 0;
      if (count === 1) heatLevel = 1;
      else if (count === 2) heatLevel = 2;
      else if (count === 3) heatLevel = 3;
      else if (count >= 4) heatLevel = 4;

      calendarDays.push({
        key: dateKey,
        day,
        count,
        heatLevel,
        empty: false,
        isToday: this.isToday(year, month, day),
      });
    }

    this.setData({
      currentYear: year,
      currentMonth: month + 1,
      currentMonthStr: `${year}年${month + 1}月`,
      calendarDays,
    });
  },

  isToday(year, month, day) {
    const now = new Date();
    return (
      now.getFullYear() === year &&
      now.getMonth() === month &&
      now.getDate() === day
    );
  },

  async fetchData(isPullDown = false, silent = false) {
    if (this.requesting) {
      if (isPullDown) wx.stopPullDownRefresh();
      return;
    }

    this.requesting = true;
    if (!isPullDown && !silent) wx.showLoading({ title: "加载中..." });

    try {
      this.allItems = await this.fetchAllItems(0, []);
      this.applyDateFilter();
    } catch (error) {
      if (error?.statusCode !== 401) {
        console.error("[yhzz_data] 获取隐患整治数据失败:", error);
        if (!silent) wx.showToast({ title: "数据加载失败", icon: "none" });
      }
    } finally {
      this.requesting = false;
      if (!isPullDown && !silent) wx.hideLoading();
      if (isPullDown) wx.stopPullDownRefresh();
    }
  },

  async fetchAllItems(pageIndex, accumulator) {
    if (pageIndex >= MAX_PAGES) return accumulator;

    const response = await request({
      url: "/yw_yhzz/",
      method: "GET",
      data: {
        skip: pageIndex * PAGE_SIZE,
        limit: PAGE_SIZE,
      },
    });

    if (response?.statusCode && response.statusCode >= 400) {
      const error = new Error(`YHZZ request failed: ${response.statusCode}`);
      error.statusCode = response.statusCode;
      throw error;
    }

    const rawItems = response?.data?.items || response?.data || [];
    const pageItems = Array.isArray(rawItems)
      ? rawItems.map(normalizeYhzzItem)
      : [];
    const nextAccumulator = accumulator.concat(pageItems);
    if (pageItems.length < PAGE_SIZE) return nextAccumulator;
    return this.fetchAllItems(pageIndex + 1, nextAccumulator);
  },

  applyDateFilter() {
    let startDate = this.data.filterStartDate;
    let endDate = this.data.filterEndDate;
    if (startDate && endDate && startDate > endDate) {
      const previousStart = startDate;
      startDate = endDate;
      endDate = previousStart;
      this.setData({ filterStartDate: startDate, filterEndDate: endDate });
    }

    const filteredItems = (this.allItems || []).filter((item) => {
      if (!startDate && !endDate) return true;
      if (!item.recordDate) return false;
      if (startDate && item.recordDate < startDate) return false;
      if (endDate && item.recordDate > endDate) return false;
      return true;
    });
    this.processData(filteredItems);
  },

  processData(items) {
    const total = items.length;
    const accepted = items.filter(
      (item) => item.statusKey === "processing",
    ).length;
    const unaccepted = items.filter((item) => item.statusKey === "pending").length;
    const closed = items.filter((item) => item.statusKey === "closed").length;
    const dailyStats = {};

    const regionStatsMap = {};
    const regionCounts = {};
    const regionCategoryMap = {};
    REGION_CARDS.forEach((region) => {
      regionStatsMap[region.key] = {
        name: region.name,
        total: 0,
        overdue: 0,
        closed: 0,
      };
      regionCounts[region.key] = 0;
      regionCategoryMap[region.key] = {
        name: region.name,
        standard: 0,
        it: 0,
        ct: 0,
        ict: 0,
      };
    });

    const personMap = {};
    items.forEach((item) => {
      if (item.recordDate) {
        dailyStats[item.recordDate] = (dailyStats[item.recordDate] || 0) + 1;
      }

      if (item.regionKey && regionStatsMap[item.regionKey]) {
        regionCounts[item.regionKey] += 1;
        regionStatsMap[item.regionKey].total += 1;
        if (item.isClosed) regionStatsMap[item.regionKey].closed += 1;
        if (!item.isClosed && item.highRisk) {
          regionStatsMap[item.regionKey].overdue += 1;
        }
        regionCategoryMap[item.regionKey][item.categoryKey] += 1;
      }

      if (!item.receiver) return;
      if (!personMap[item.receiver]) {
        personMap[item.receiver] = {
          name: item.receiver,
          total: 0,
          closed: 0,
        };
      }
      personMap[item.receiver].total += 1;
      if (item.isClosed) personMap[item.receiver].closed += 1;
    });

    const acceptedPercentage = total > 0 ? (accepted / total) * 100 : 0;
    const unacceptedPercentage = total > 0 ? (unaccepted / total) * 100 : 0;
    const closedPercentage = total > 0 ? (closed / total) * 100 : 0;

    const regionCards = REGION_CARDS.map((card) => ({
      ...card,
      count: regionCounts[card.key] || 0,
    }));

    const regionStats = REGION_CARDS.map((region) => {
      const row = regionStatsMap[region.key];
      const rate = row.total > 0 ? Math.round((row.closed / row.total) * 100) : null;
      return {
        ...row,
        completionRate: rate === null ? "-" : `${rate}%`,
        rateClass: getRateClass(rate),
        sortValue: rate === null ? -1 : rate,
      };
    }).sort((a, b) => b.sortValue - a.sortValue || b.total - a.total);

    const totalRow = regionStats.reduce(
      (result, row) => ({
        ...result,
        total: result.total + row.total,
        closed: result.closed + row.closed,
        overdue: result.overdue + row.overdue,
      }),
      { name: "全市总计", total: 0, closed: 0, overdue: 0 },
    );
    const totalRate =
      totalRow.total > 0
        ? Math.round((totalRow.closed / totalRow.total) * 100)
        : null;
    regionStats.push({
      ...totalRow,
      completionRate: totalRate === null ? "-" : `${totalRate}%`,
      rateClass: getRateClass(totalRate),
      isTotal: true,
    });

    const regionCategoryStats = REGION_CARDS.map((region) => {
      const row = regionCategoryMap[region.key];
      const categoryTotal = CATEGORY_KEYS.reduce(
        (sum, key) => sum + row[key],
        0,
      );
      const standardPercent =
        categoryTotal > 0 ? Math.round((row.standard / categoryTotal) * 100) : 0;
      const itPercent =
        categoryTotal > 0 ? Math.round((row.it / categoryTotal) * 100) : 0;
      const ctPercent =
        categoryTotal > 0 ? Math.round((row.ct / categoryTotal) * 100) : 0;
      const ictPercent =
        categoryTotal > 0
          ? Math.max(0, 100 - standardPercent - itPercent - ctPercent)
          : 0;
      return {
        ...row,
        total: categoryTotal,
        totalText: String(categoryTotal),
        standardPercent,
        itPercent,
        ctPercent,
        ictPercent,
      };
    });

    const people = Object.values(personMap);
    const maxAssigned = people.reduce(
      (maximum, person) => Math.max(maximum, person.total),
      0,
    );
    const personStats = people
      .map((person) => {
        const rate = person.total > 0 ? person.closed / person.total : 0;
        const workloadScore =
          maxAssigned > 0 ? (person.total / maxAssigned) * 100 : 0;
        return {
          ...person,
          completionRate: `${Math.round(rate * 100)}%`,
          completionRateNumber: Math.round(rate * 100),
          score: rate * 60 + workloadScore * 0.4,
        };
      })
      .sort((a, b) => b.score - a.score || b.closed - a.closed)
      .map((person, index) => {
        let iconColor = "#cbd5e1";
        if (index === 0) iconColor = "#fbbf24";
        else if (index === 1) iconColor = "#94a3b8";
        else if (index === 2) iconColor = "#fb923c";
        else if (index < 10) iconColor = "#60a5fa";

        let rankBadgeClass = "";
        if (index === 0) rankBadgeClass = "rank-1";
        else if (index === 1) rankBadgeClass = "rank-2";
        else if (index === 2) rankBadgeClass = "rank-3";

        return {
          ...person,
          rank: index + 1,
          iconColor,
          rankBadgeClass,
        };
      });

    this.setData(
      {
        total,
        accepted,
        unaccepted,
        closed,
        acceptedPercentage,
        unacceptedPercentage,
        closedPercentage,
        pieStop1: acceptedPercentage,
        pieStop2: acceptedPercentage + unacceptedPercentage,
        regionCards,
        regionStats,
        regionCategoryStats,
        dailyStats,
        personStats,
      },
      () => {
        this.generateCalendar(this.data.currentYear, this.data.currentMonth - 1);
      },
    );
  },

  onShareAppMessage() {
    return {
      title: "隐患整治分析",
      path: "/pages/home/yhzz_data/index",
    };
  },

  onShareTimeline() {
    return {
      title: "隐患整治分析",
      query: "",
    };
  },
});
