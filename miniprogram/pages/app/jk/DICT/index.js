const auth = require("../../../../utils/session/auth");
const { request } = require("../../../../utils/network/request");
const { formatTime } = require("../../../../utils/format/dateTime");
const themeBehavior = require("../../../../utils/ui/themeBehavior");

/** 市/区县选项常量 */
const CITY_OPTIONS = [
  { label: "市公司", value: "市公司" },
  { label: "船山分公司", value: "船山分公司" },
  { label: "安居分公司", value: "安居分公司" },
  { label: "大英分公司", value: "大英分公司" },
  { label: "射洪分公司", value: "射洪分公司" },
  { label: "蓬溪分公司", value: "蓬溪分公司" },
];

/** 客户类别选项常量 */
const CUSTOMER_CATEGORY_OPTIONS = [
  { label: "党政", value: "党政" },
  { label: "金融", value: "金融" },
  { label: "医疗", value: "医疗" },
  { label: "教育", value: "教育" },
  { label: "交通", value: "交通" },
  { label: "警务", value: "警务" },
  { label: "工业", value: "工业" },
  { label: "其他", value: "其他" },
];

/** 需求类别选项常量 */
const REQUIREMENT_CATEGORY_OPTIONS = [
  { label: "ICT项目", value: "ICT项目" },
  { label: "IT项目", value: "IT项目" },
  { label: "CT项目", value: "CT项目" },
  { label: "标准产品", value: "标准产品" },
];

Page({
  behaviors: [themeBehavior],

  /**
   * 页面的初始数据
   */
  data: {
    formData: {
      about_name: "",
      record_date: "",
      city_district: "",
      customer_category: "",
      requirement_category: "",
      is_order_received: 0,
      reporter_name: "",
      reporter_phone: "",
      reporter_specialty: "",
      main_requirement: "",
      requirement_description: "",
      customer_address: "",
      site_contact: "",
      other_remarks: "",
    },
    submitting: false,
    pickerVisible: false,
    pickerTitle: "",
    pickerOptions: [],
    pickerValue: [],
    pickerKey: "",
    datePickerVisible: false,
  },

  /**
   * 生命周期函数--监听页面加载
   */
  onLoad() {
    this.initFormData();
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

  /**
   * 初始化表单数据，自动填充用户信息
   */
  async initFormData() {
    try {
      let userInfo = await auth.fetchMe();

      if (!userInfo) {
        userInfo = auth.getUserInfo();
      }

      if (!userInfo) {
        const now = new Date();
        const formattedDate = formatTime(now).replace(/\//g, "-");
        this.setData({
          "formData.record_date": formattedDate,
        });
        return;
      }

      const now = new Date();
      const formattedDate = formatTime(now).replace(/\//g, "-");

      let cityDistrict = "";
      const department = userInfo.department || "";

      // 解析部门获取所在区县
      if (department.includes("/")) {
        const parts = department.split("/").map((p) => p.trim());
        if (parts.length >= 2) {
          cityDistrict = parts[1];
        }
      }

      // 批量更新数据，减少 setData 次数
      this.setData({
        "formData.about_name": userInfo.real_name || userInfo.nickname || "",
        "formData.reporter_name": userInfo.real_name || userInfo.nickname || "",
        "formData.reporter_phone": userInfo.phone || "",
        "formData.reporter_specialty": department || "政企客户中心",
        "formData.city_district": cityDistrict,
        "formData.record_date": formattedDate,
      });
    } catch (error) {
      console.error("Init form data failed:", error);
    }
  },

  /**
   * 处理输入框内容变化
   * @param {Object} e 事件对象
   */
  onInputChange(e) {
    const { key } = e.currentTarget.dataset;
    const { value } = e.detail;
    this.setData({
      [`formData.${key}`]: value,
    });
  },

  /**
   * 点击选择器
   * @param {Object} e 事件对象
   */
  onPickerClick(e) {
    const { key } = e.currentTarget.dataset;
    let options = [];
    let title = "";

    if (key === "city_district") {
      options = CITY_OPTIONS;
      title = "选择市/区县";
    } else if (key === "customer_category") {
      options = CUSTOMER_CATEGORY_OPTIONS;
      title = "选择客户类别";
    } else if (key === "requirement_category") {
      options = REQUIREMENT_CATEGORY_OPTIONS;
      title = "选择需求类别";
    }

    const currentValue = this.data.formData[key];

    this.setData({
      pickerVisible: true,
      pickerTitle: title,
      pickerOptions: options,
      pickerValue: currentValue ? [currentValue] : [],
      pickerKey: key,
    });
  },

  /**
   * 确认选择器结果
   * @param {Object} e 事件对象
   */
  onPickerConfirm(e) {
    const { value } = e.detail;
    const { pickerKey } = this.data;
    this.setData({
      [`formData.${pickerKey}`]: value[0],
      pickerVisible: false,
    });
  },

  /**
   * 取消选择器
   */
  onPickerCancel() {
    this.setData({ pickerVisible: false });
  },

  /**
   * 点击日期选择器
   */
  onDatePickerClick() {
    this.setData({ datePickerVisible: true });
  },

  /**
   * 确认日期选择
   * @param {Object} e 事件对象
   */
  onDateConfirm(e) {
    const { value } = e.detail;
    this.setData({
      "formData.record_date": value,
      datePickerVisible: false,
    });
  },

  /**
   * 取消日期选择
   */
  onDateCancel() {
    this.setData({ datePickerVisible: false });
  },

  /**
   * 提交表单
   */
  async onSubmit() {
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录可使用该功能，是否登录？",
      });
      return;
    }
    const { formData } = this.data;

    // 1. 表单校验
    if (!this.validateForm(formData)) return;

    // 2. 弹出确认对话框
    wx.showModal({
      title: "提交确认",
      content: "确定要提交这条支撑需求申请吗？",
      confirmColor: "#2979ff",
      success: async (res) => {
        if (res.confirm) {
          this.executeSubmit(formData);
        }
      },
    });
  },

  /**
   * 执行实际的提交操作
   * @param {Object} formData
   */
  async executeSubmit(formData) {
    this.setData({ submitting: true });

    try {
      const submitData = {
        ...formData,
        is_order_received: String(formData.is_order_received) === "1" ? 1 : 0,
      };
      const res = await request({
        url: "/yw_dicts/",
        method: "POST",
        data: submitData,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        wx.showToast({
          title: "提交成功",
          icon: "success",
          duration: 2000,
        });

        // 延迟跳转，确保用户看到成功提示
        setTimeout(() => {
          wx.navigateBack();
        }, 2000);
      } else {
        const errorMsg = res.data?.detail || "未知错误";
        this.showError(`提交失败：${errorMsg}`);
      }
    } catch (err) {
      console.error("Submit failed:", err);
      this.showError("网络请求失败，请稍后重试");
    } finally {
      this.setData({ submitting: false });
    }
  },

  /**
   * 表单简单校验
   * @param {Object} data 表单数据
   * @returns {Boolean} 是否校验通过
   */
  validateForm(data) {
    if (!data.city_district) {
      this.showError("请选择市/区县");
      return false;
    }
    if (!data.customer_category) {
      this.showError("请选择客户类别");
      return false;
    }
    if (!data.requirement_category) {
      this.showError("请选择需求类别");
      return false;
    }
    if (!data.main_requirement) {
      this.showError("请输入主要需求");
      return false;
    }
    return true;
  },

  /**
   * 显示错误提示
   * @param {String} msg 错误信息
   */
  showError(msg) {
    wx.showToast({
      title: msg,
      icon: "none",
      duration: 2000,
    });
  },
});
