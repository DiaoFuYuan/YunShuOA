const auth = require("../../utils/session/auth");
const { request } = require("../../utils/network/request");
const themeBehavior = require("../../utils/ui/themeBehavior");

Page({
  behaviors: [themeBehavior],
  data: {
    tableOptions: ["宽带发展酬金", "家庭市场价值提升", "号卡酬金发展"],
    tableIndex: 2,
    currentTitle: "号卡酬金发展",
    columnLabels: {
      open_time: "办理时间",
      chl_name: "开户渠道名称",
      base_value: "酬金基数",
      potential_base_reward: "可能基础酬金",
    },
    list: [],
    loading: false,
    page: 0,
    pageSize: 20,
    hasMore: true,
    countyOptions: ["区县(全部)", "大英", "船山", "蓬溪", "射洪", "安居"],
    countyIndex: 0,
    totalCount: null,
    countLoading: false,
    filterSummary: "",
    activeFilters: [],
    displayFilters: [],
    moreFilterCount: 0,
    matchText: "",
    loadedText: "",
    filters: {
      county_name: "",
      login_no: "",
      id_no: "",
    },

    loginRequired: false,
  },

  onLoad() {
    if (!auth.isLoggedIn()) {
      this.setData({
        loginRequired: true,
        list: [],
        loading: false,
      });
      return;
    }

    this.setData({ loginRequired: false });
    this.refreshData();
  },

  goLogin() {
    auth.ensureLogin();
  },

  getColumnLabels(tableName) {
    if (tableName === "宽带发展酬金" || tableName === "家庭市场价值提升") {
      return {
        open_time: "开户时间",
        chl_name: tableName === "宽带发展酬金" ? "开户渠道.1" : "渠道",
        base_value: "结算基数",
        potential_base_reward: "可能酬金",
      };
    }
    return {
      open_time: "办理时间",
      chl_name: "开户渠道名称",
      base_value: "酬金基数",
      potential_base_reward: "可能基础酬金",
    };
  },

  onTableChange(e) {
    const index = Number(e.detail?.index) || 0;
    const title =
      e.detail?.title ||
      this.data.tableOptions[index] ||
      this.data.currentTitle;
    this.setData(
      {
        tableIndex: index,
        currentTitle: title,
        columnLabels: this.getColumnLabels(title),
      },
      () => {
        this.refreshData();
      },
    );
  },

  onCountyPickerChange(e) {
    const countyIndex = Number(e.detail.value) || 0;
    const selected = this.data.countyOptions[countyIndex] || "";
    const countyName = countyIndex === 0 ? "" : selected;

    this.setData({
      countyIndex,
      "filters.county_name": countyName,
    });
  },

  onLoginNoInput(e) {
    this.setData({
      "filters.login_no": e.detail.value,
    });
  },

  onIdNoInput(e) {
    this.setData({
      "filters.id_no": e.detail.value,
    });
  },

  buildFilterSummary(override = {}) {
    const filters = override.filters || this.data.filters;
    const totalCount = Object.prototype.hasOwnProperty.call(
      override,
      "totalCount",
    )
      ? override.totalCount
      : this.data.totalCount;
    const countLoading = Object.prototype.hasOwnProperty.call(
      override,
      "countLoading",
    )
      ? override.countLoading
      : this.data.countLoading;
    const listLength = Object.prototype.hasOwnProperty.call(
      override,
      "listLength",
    )
      ? override.listLength
      : (this.data.list || []).length;

    const parts = [];
    if (filters.county_name) parts.push(`区县:${filters.county_name}`);
    if (filters.login_no) parts.push(`工号含:${filters.login_no}`);
    if (filters.id_no) parts.push(`号码含:${filters.id_no}`);

    const cond = parts.length > 0 ? parts.join(" ") : "全部";
    if (countLoading) return `${cond}  查询中...  已加载:${listLength}条`;
    if (typeof totalCount === "number")
      return `${cond}  匹配:${totalCount}条  已加载:${listLength}条`;
    return `${cond}  已加载:${listLength}条`;
  },

  updateFilterSummary(override = {}) {
    const filters = override.filters || this.data.filters;
    const totalCount = Object.prototype.hasOwnProperty.call(
      override,
      "totalCount",
    )
      ? override.totalCount
      : this.data.totalCount;
    const countLoading = Object.prototype.hasOwnProperty.call(
      override,
      "countLoading",
    )
      ? override.countLoading
      : this.data.countLoading;
    const listLength = Object.prototype.hasOwnProperty.call(
      override,
      "listLength",
    )
      ? override.listLength
      : (this.data.list || []).length;

    const activeFilters = [];
    if (filters.county_name) activeFilters.push(`区县:${filters.county_name}`);
    if (filters.login_no) activeFilters.push(`工号含:${filters.login_no}`);
    if (filters.id_no) activeFilters.push(`号码含:${filters.id_no}`);

    const displayFilters = activeFilters.slice(0, 2);
    const moreFilterCount = Math.max(
      activeFilters.length - displayFilters.length,
      0,
    );

    let matchText = "匹配 --";
    if (countLoading) {
      matchText = "查询中...";
    } else if (typeof totalCount === "number") {
      matchText = `匹配 ${totalCount} 条`;
    }
    const loadedText = `已加载 ${listLength} 条`;

    this.setData({
      filterSummary: this.buildFilterSummary(override),
      activeFilters,
      displayFilters,
      moreFilterCount,
      matchText,
      loadedText,
    });
  },

  fetchCount() {
    this.setData({ countLoading: true }, () => {
      this.updateFilterSummary({ countLoading: true });
    });

    const params = {
      table: (this.data.currentTitle || "").trim(),
      county_name: (this.data.filters.county_name || "").trim(),
      login_no: (this.data.filters.login_no || "").trim(),
      id_no: (this.data.filters.id_no || "").trim(),
    };

    request({
      url: "/remunerations/count",
      method: "GET",
      data: params,
    })
      .then((res) => {
        if (
          res.statusCode === 200 &&
          res.data &&
          typeof res.data.count === "number"
        ) {
          this.setData(
            {
              totalCount: res.data.count,
              countLoading: false,
            },
            () => {
              this.updateFilterSummary({
                totalCount: res.data.count,
                countLoading: false,
              });
            },
          );
          return;
        }

        this.setData(
          {
            totalCount: null,
            countLoading: false,
          },
          () => {
            this.updateFilterSummary({ totalCount: null, countLoading: false });
          },
        );
      })
      .catch(() => {
        this.setData(
          {
            totalCount: null,
            countLoading: false,
          },
          () => {
            this.updateFilterSummary({ totalCount: null, countLoading: false });
          },
        );
      });
  },

  refreshData() {
    this.setData(
      {
        list: [],
        page: 0,
        hasMore: true,
        totalCount: null,
      },
      () => {
        this.updateFilterSummary({ totalCount: null, listLength: 0 });
        this.fetchCount();
        this.fetchData();
      },
    );
  },

  applyFilters() {
    this.refreshData();
  },

  resetFilters() {
    this.setData(
      {
        countyIndex: 0,
        filters: {
          county_name: "",
          login_no: "",
          id_no: "",
        },
        list: [],
        page: 0,
        hasMore: true,
      },
      () => {
        this.refreshData();
      },
    );
  },

  normalizeItem(raw) {
    if (!raw || typeof raw !== "object") return {};

    if (raw.login_no !== undefined || raw.id_no !== undefined) {
      return raw;
    }

    return {
      id: raw.id,
      login_no: raw["工号"],
      id_no: raw["号码"],
      open_time: raw["办理时间"] ?? raw["开户时间"],
      base_value: raw["酬金基数"] ?? raw["结算基数"],
      county_name: raw["区县"],
      org_area_name: raw["服务中心"],
      group_id: raw["开户渠道"],
      chl_name: raw["开户渠道名称"] ?? raw["开户渠道.1"] ?? raw["渠道"],
      class_name: raw["渠道类型"],
      flag2: raw["场景"],
      ratio: raw["计算比例"],
      potential_base_reward: raw["可能基础酬金"] ?? raw["可能酬金"],
    };
  },

  fetchData() {
    if (this.data.loading || !this.data.hasMore) return;

    this.setData({ loading: true });

    const { page, pageSize } = this.data;

    const params = {
      skip: page * pageSize,
      limit: pageSize,
      table: (this.data.currentTitle || "").trim(),
      county_name: (this.data.filters.county_name || "").trim(),
      login_no: (this.data.filters.login_no || "").trim(),
      id_no: (this.data.filters.id_no || "").trim(),
    };

    request({
      url: "/remunerations/",
      method: "GET",
      data: params,
    })
      .then((res) => {
        if (res.statusCode === 200) {
          const rawData = Array.isArray(res.data) ? res.data : [];
          const newData = rawData.map((item) => this.normalizeItem(item));
          const merged = this.data.list.concat(newData);
          this.setData(
            {
              list: merged,
              page: page + 1,
              hasMore: newData.length === pageSize,
              loading: false,
            },
            () => {
              this.updateFilterSummary({ listLength: merged.length });
            },
          );
        } else {
          wx.showToast({
            title: "加载失败",
            icon: "none",
          });
          this.setData({ loading: false });
        }
      })
      .catch((err) => {
        console.error(err);
        wx.showToast({
          title: "网络错误",
          icon: "none",
        });
        this.setData({ loading: false });
      });
  },

  loadMore() {
    this.fetchData();
  },
});
