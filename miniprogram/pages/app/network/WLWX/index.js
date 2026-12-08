const themeBehavior = require("../../../../utils/ui/themeBehavior");

const RAW_ORDERS = [
  {
    id: "WL20260528001",
    title: "家庭宽带新装",
    customer: "张先生",
    phone: "138****8888",
    address: "幸福花园3号楼2单元402",
    status: "pending",
    priority: "urgent",
    type: "宽带装机",
    appointmentTime: "2026-05-28 10:00",
    dispatchTime: "2026-05-28 09:20",
    deadline: "2026-05-28 10:00",
    distance: "1.2km",
    grid: "高新网格",
    tags: ["FTTR", "上门预约"],
    progress: "待接单",
  },
  {
    id: "WL20260528005",
    title: "千兆宽带故障处理",
    customer: "李女士",
    phone: "139****1234",
    address: "蓝天大厦A座1505",
    status: "accepted",
    priority: "high",
    type: "故障维修",
    appointmentTime: "2026-05-28 14:30",
    dispatchTime: "2026-05-28 12:45",
    deadline: "2026-05-28 14:30",
    distance: "2.8km",
    grid: "武侯网格",
    tags: ["弱光", "需测速"],
    progress: "已接单",
  },
  {
    id: "WL20260528009",
    title: "企业专线巡检回单",
    customer: "王经理",
    phone: "137****5678",
    address: "科技园区创业中心",
    status: "finished",
    priority: "normal",
    type: "专线巡检",
    appointmentTime: "2026-05-28 16:00",
    dispatchTime: "2026-05-28 13:30",
    deadline: "2026-05-28 16:00",
    distance: "4.1km",
    grid: "高新园区",
    tags: ["专线巡检"],
    progress: "已完结",
  },
  {
    id: "WL20260528003",
    title: "光猫更换与入户测试",
    customer: "赵先生",
    phone: "159****7712",
    address: "成都市青羊区金沙西园 12 栋",
    status: "pending",
    priority: "normal",
    type: "设备更换",
    appointmentTime: "2026-05-28 17:30",
    dispatchTime: "10:05",
    deadline: "今日 17:30",
    distance: "3.6km",
    grid: "青羊网格",
    tags: ["光猫离线", "需备件"],
    progress: "待接单",
  },
  {
    id: "WL20260528004",
    title: "IPTV 无法播放",
    customer: "陈女士",
    phone: "177****2109",
    address: "成都市成华区建设南路蓝光公寓 6 栋",
    status: "accepted",
    priority: "normal",
    type: "电视维修",
    appointmentTime: "2026-05-28 18:00",
    dispatchTime: "10:28",
    deadline: "今日 18:00",
    distance: "5.4km",
    grid: "成华网格",
    tags: ["机顶盒", "用户在家"],
    progress: "已接单",
  },
];

const FILTERS = [
  { key: "all", label: "全部" },
  { key: "pending", label: "未接单" },
  { key: "accepted", label: "已接单" },
  { key: "finished", label: "已完结" },
];

const STATUS_META = {
  pending: { label: "未接单", icon: "time", color: "#e65100", className: "pending" },
  accepted: { label: "已接单", icon: "tools", color: "#0052d9", className: "accepted" },
  finished: { label: "已完结", icon: "check-circle", color: "#2e7d32", className: "finished" },
};

function getPriorityLabel(priority) {
  if (priority === "urgent") return "紧急";
  if (priority === "high") return "高优";
  return "普通";
}

Page({
  behaviors: [themeBehavior],

  data: {
    activeFilter: "all",
    keyword: "",
    filters: [],
    orders: [],
    visibleOrders: [],
    stats: {
      all: 0,
      pending: 0,
      accepted: 0,
      finished: 0,
    },
  },

  onLoad() {
    const orders = RAW_ORDERS.map((item) => ({
      ...item,
      statusLabel: STATUS_META[item.status]?.label || "",
      statusIcon: STATUS_META[item.status]?.icon || "file",
      statusColor: STATUS_META[item.status]?.color || "#64748b",
      statusClass: STATUS_META[item.status]?.className || "normal",
      priorityLabel: getPriorityLabel(item.priority),
    }));

    this.setData({ orders }, () => {
      this.refreshView();
    });
  },

  onPullDownRefresh() {
    this.refreshView();
    wx.stopPullDownRefresh();
    wx.showToast({ title: "已刷新", icon: "success" });
  },

  refreshView() {
    const stats = this.buildStats(this.data.orders);
    const filters = FILTERS.map((item) => ({
      ...item,
      count: stats[item.key] || 0,
    }));
    const visibleOrders = this.filterOrders();
    this.setData({ stats, filters, visibleOrders });
  },

  buildStats(orders) {
    return orders.reduce(
      (acc, item) => {
        acc.all += 1;
        if (acc[item.status] !== undefined) acc[item.status] += 1;
        return acc;
      },
      { all: 0, pending: 0, accepted: 0, finished: 0 },
    );
  },

  filterOrders() {
    const activeFilter = this.data.activeFilter;
    const keyword = String(this.data.keyword || "").trim().toLowerCase();
    return this.data.orders.filter((item) => {
      const statusMatch = activeFilter === "all" || item.status === activeFilter;
      if (!statusMatch) return false;
      if (!keyword) return true;
      return [item.id, item.title, item.customer, item.address, item.type, item.grid]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    });
  },

  onFilterTap(e) {
    const key = String(e.currentTarget.dataset.key || "all");
    this.setData({ activeFilter: key }, () => {
      this.refreshView();
    });
  },

  onKeywordInput(e) {
    this.setData({ keyword: String(e.detail.value || "") }, () => {
      this.refreshView();
    });
  },

  clearKeyword() {
    this.setData({ keyword: "" }, () => {
      this.refreshView();
    });
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  onCallTap(e) {
    wx.showToast({ title: `联系${e.currentTarget.dataset.customer || "客户"}`, icon: "none" });
  },

  onNavigateTap() {
    wx.showToast({ title: "导航功能待接入", icon: "none" });
  },

  onPrimaryAction(e) {
    const id = String(e.currentTarget.dataset.id || "");
    const action = String(e.currentTarget.dataset.action || "");
    const orders = this.data.orders.map((item) => {
      if (item.id !== id) return item;
      if (action === "accept") {
        return {
          ...item,
          status: "accepted",
          progress: "已接单",
          statusLabel: STATUS_META.accepted.label,
          statusIcon: STATUS_META.accepted.icon,
          statusColor: STATUS_META.accepted.color,
          statusClass: STATUS_META.accepted.className,
        };
      }
      if (action === "finish") {
        return {
          ...item,
          status: "finished",
          progress: "已完结",
          statusLabel: STATUS_META.finished.label,
          statusIcon: STATUS_META.finished.icon,
          statusColor: STATUS_META.finished.color,
          statusClass: STATUS_META.finished.className,
        };
      }
      return item;
    });

    this.setData({ orders }, () => {
      this.refreshView();
      wx.showToast({
        title: action === "accept" ? "接单成功" : "回单完成",
        icon: "success",
      });
    });
  },
});
