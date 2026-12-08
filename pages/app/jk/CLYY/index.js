const themeBehavior = require("../../../../utils/ui/themeBehavior");

const STOCK_CARDS = [
  {
    id: "zx",
    title: "专线存量纳管",
    tag: "专线",
    desc: "专线客户续签与纳管卡单",
    icon: "/static/fontawesome/solid/server.svg",
    color: "blue",
    path: "/pages/app/jk/CLYY/ZXNG/index",
    enabled: true,
  },
  {
    id: "idc",
    title: "IDC存量纳管",
    tag: "IDC",
    desc: "IDC客户存量业务卡单",
    icon: "/static/fontawesome/solid/database.svg",
    color: "purple",
    enabled: false,
  },
  {
    id: "qk",
    title: "企宽存量纳管",
    tag: "企宽",
    desc: "企业宽带存量维护卡单",
    icon: "/static/fontawesome/solid/wifi.svg",
    color: "green",
    enabled: false,
  },
  {
    id: "dc",
    title: "短彩存量纳管",
    tag: "短彩",
    desc: "短彩业务存量运营卡单",
    icon: "/static/fontawesome/solid/comment-dots.svg",
    color: "orange",
    enabled: false,
  },
  {
    id: "cloud",
    title: "公有云存量纳管",
    tag: "云",
    desc: "公有云客户存量业务卡单",
    icon: "/static/fontawesome/solid/cloud.svg",
    color: "cyan",
    enabled: false,
  },
  {
    id: "qly",
    title: "千里眼存量纳管",
    tag: "千里眼",
    desc: "视频监控存量运营卡单",
    icon: "/static/fontawesome/solid/gauge-high.svg",
    color: "red",
    enabled: false,
  },
];

Page({
  behaviors: [themeBehavior],

  data: {
    keyword: "",
    cards: STOCK_CARDS,
    filteredCards: STOCK_CARDS,
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  onSearchInput(e) {
    const keyword = String(e.detail.value || "").trim();
    this.setData({ keyword }, () => this.applyFilter());
  },

  onSearchClear() {
    this.setData({ keyword: "" }, () => this.applyFilter());
  },

  applyFilter() {
    const keyword = this.data.keyword.toLowerCase();
    const filteredCards = keyword
      ? STOCK_CARDS.filter((item) => {
        const haystack = `${item.title}${item.tag}${item.desc}`.toLowerCase();
        return haystack.includes(keyword);
      })
      : STOCK_CARDS;
    this.setData({ filteredCards });
  },

  onCardTap(e) {
    const { id } = e.currentTarget.dataset;
    const item = STOCK_CARDS.find((card) => card.id === id);
    if (!item) return;
    if (!item.enabled || !item.path) {
      wx.showToast({ title: "功能建设中", icon: "none" });
      return;
    }
    wx.navigateTo({ url: item.path });
  },
});
