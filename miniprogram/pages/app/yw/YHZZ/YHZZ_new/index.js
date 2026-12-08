const themeBehavior = require("../../../../../utils/ui/themeBehavior");
const { request, uploadFile } = require("../../../../../utils/network/request");
const auth = require("../../../../../utils/session/auth");
const { fetchNearbyOptions } = require("../../../../../utils/map/mapServices");

const getUserName = (userInfo = {}) =>
  userInfo.real_name ||
  userInfo.realName ||
  userInfo.user_name ||
  userInfo.userName ||
  userInfo.nick_name ||
  userInfo.nickName ||
  userInfo.nickname ||
  userInfo.name ||
  "";

const getUserContact = (userInfo = {}) =>
  userInfo.phonenumber ||
  userInfo.phone ||
  userInfo.phoneNumber ||
  userInfo.mobile ||
  "";

const getUserGrid = (userInfo = {}) =>
  userInfo.department ||
  userInfo.dept?.deptName ||
  userInfo.dept?.dept_name ||
  userInfo.dept_name ||
  userInfo.deptName ||
  "";

const EMPTY_FORM = {
  submitter_name: "",
  submitter_grid: "",
  submitter_contact: "",
  customer_name: "",
  dedicated_line_id: "",
  dedicated_line_category: "",
  protection_level: "",
  hazard_location: "",
  hazard_big_category: "",
  hazard_category_1: "",
  hazard_category_2: "",
  hazard_category_3: "",
  hazard_category_4: "",
  fault_frequency: "",
  hazard_cause: "",
  need_budget_cost: null,
  hazard_assessment: "",
  proposed_solution: "",
};

const REPORTER_FIELDS = [
  { key: "submitter_name", label: "填报人", emptyText: "未获取" },
  { key: "submitter_contact", label: "填报人电话", emptyText: "未获取" },
  { key: "submitter_grid", label: "所属网格", emptyText: "未获取当前部门", valueClass: "grid-value" },
];

const CUSTOMER_FIELDS = [
  { key: "customer_name", label: "客户名称", placeholder: "请输入客户名称" },
  { key: "dedicated_line_id", label: "专线标识", placeholder: "请输入专线标识" },
  {
    key: "dedicated_line_category",
    label: "专线类别",
    placeholder: "请选择专线类别",
    options: ["互联网专线", "MPLS VPN专线", "数据专线"],
  },
  {
    key: "protection_level",
    label: "保障等级",
    placeholder: "请选择保障等级",
    options: ["普通", "A", "AA", "AAA"],
  },
];

const HAZARD_BIG_CATEGORY_OPTIONS = [
  { label: "集客类", value: "集客类", color: "#198aff", textClass: "hazard-category-text--customer", checked: false },
  { label: "传输类", value: "传输类", color: "#18a058", textClass: "hazard-category-text--transport", checked: false },
  { label: "综资类", value: "综资类", color: "#a855f7", textClass: "hazard-category-text--zongzi", checked: false },
];

const HAZARD_CATEGORY_1_OPTIONS = [
  "连接件/联接端口",
  "客户端/上联传输设备",
  "光缆",
  "不明原因",
];

const FAULT_FREQUENCY_OPTIONS = [
  "暂无故障",
  "季度故障频次2-3次",
  "月故障频次2-4次",
  "周故障频次1次以上",
];

const HAZARD_ASSESSMENT_OPTIONS = [
  { label: "高风险", value: "高风险", color: "#e34d59", textClass: "assessment-text--high", checked: false },
  { label: "中风险", value: "中风险", color: "#ed7b2f", textClass: "assessment-text--medium", checked: false },
  { label: "低风险", value: "低风险", color: "#18a058", textClass: "assessment-text--low", checked: false },
  { label: "无风险", value: "无风险", color: "#7a8494", textClass: "assessment-text--none", checked: false },
];

const EMPTY_HAZARD_CASCADE_OPTIONS = {
  hazard_category_2: [],
  hazard_category_3: [],
  hazard_category_4: [],
};

// 隐患一类 -> 隐患二类 -> 隐患三类 -> 隐患四类（四类为空表示该分支无四类选项）
const HAZARD_CASCADE_OPTIONS = {
  "连接件/联接端口": {
    "客户端尾纤": {
      "鼠患": ["啃咬"],
      "人为损坏": [
        "客户搬动拔纤",
        "客户意外损坏",
        "测试演练",
        "停机/销户客户拔纤",
        "二级分光被拔纤",
      ],
      "材质问题": ["年限久，老化1"],
    },
    光交跳纤: {
      "材质问题": ["一二级线路人员处理"],
    },
    皮线: {
      "意外损断": ["挤压/盘纤半径小/老化"],
      "人为损坏": ["挂断/夹断"],
      "材质问题": ["弱光、老化"],
      "鼠患1": ["啃咬1"],
      "熔接处": ["自然断裂"],
    },
    法兰盘: {
      "材质问题": ["年限久，老化2"],
    },
    分光器: {
      "材质问题": ["分光器端口光衰"],
      "人为破坏/自然灾害": ["丢失", "拉扯出DP箱"],
    },
    光模块: {
      "材质问题": ["损坏、老化"],
    },
  },
  "客户端/上联传输设备": {
    光猫: {
      "设备问题": ["质量问题2", "OAM断电告警不可用"],
      "人为损坏": ["客户不用，设备丢失"],
    },
    光收: {
      "设备问题": [
        "OAM未开启",
        "设备不具备OAM",
        "非PON电口断电告警缺失",
        "双路由告警",
        "板卡问题",
        "客户侧停电/关电",
      ],
    },
    "SPN/OTN/PTN": {
      "设备问题": [
        "OAM未开启",
        "设备不具备OAM",
        "非PON电口断电告警缺失",
        "双路由告警",
        "板卡问题",
        "客户侧停电/关电",
      ],
      "数据问题": ["时隙错误", "端口误关联"],
    },
    基站: {
      "OLT割接": ["数据问题"],
      "传输割接": ["极简打造"],
      "设备问题": ["电源问题", "板卡、端口"],
    },
  },
  光缆: {
    一级: {
      "人为破坏": ["市政施工", "传输割接", "工地施工", "车辆挂断", "火灾", "锄草挖断"],
      "不明原因": ["自然断芯1"],
      动物: ["啃咬3"],
      "弱光": [],
    },
    二级: {
      动物: ["啃咬2"],
      "人为破坏": [
        "市政施工2",
        "工地施工2",
        "建设割接",
        "老旧小区改造",
        "车辆挂断2",
        "锄草挖断2",
        "隐患处理",
        "火灾2",
        "装修夹断",
      ],
      "不明原因": ["自然断芯", "电杆断裂"],
      "弱光2": [],
    },
  },
  不明原因: {
    自动恢复: {
      "30分钟以内": [],
      "30分钟到60分钟": [],
    },
  },
};

const HAZARD_FIELDS = [
  { key: "hazard_location", label: "隐患位置", placeholder: "请输入隐患位置" },
  { key: "hazard_big_category", label: "隐患大类" },
  {
    key: "hazard_category_1",
    label: "隐患一类",
    placeholder: "请选择隐患一类",
    options: HAZARD_CATEGORY_1_OPTIONS,
  },
  { key: "hazard_category_2", label: "隐患二类", placeholder: "请选择隐患二类", cascadePicker: true },
  { key: "hazard_category_3", label: "隐患三类", placeholder: "请选择隐患三类", cascadePicker: true },
  { key: "hazard_category_4", label: "隐患四类", placeholder: "请选择隐患四类", cascadePicker: true },
  {
    key: "fault_frequency",
    label: "故障频次",
    placeholder: "请选择故障频次",
    options: FAULT_FREQUENCY_OPTIONS,
  },
];

const HAZARD_TEXT_FIELDS = [
  { key: "hazard_cause", label: "隐患问题原因", placeholder: "请详细描述隐患问题原因...", maxlength: 500, required: true },
];

const BUDGET_COST_OPTIONS = [
  { label: "是", value: true, checked: false },
  { label: "否", value: false, checked: false },
];

const MAX_HAZARD_IMAGE_COUNT = 9;

const formatApiError = (detail) => {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail[0]?.msg || "";
  return detail?.msg || "";
};

Page({
  behaviors: [themeBehavior],

  data: {
    form: { ...EMPTY_FORM },
    reporterFields: REPORTER_FIELDS,
    customerFields: CUSTOMER_FIELDS,
    hazardFields: HAZARD_FIELDS,
    hazardTextFields: HAZARD_TEXT_FIELDS,
    budgetCostOptions: BUDGET_COST_OPTIONS,
    hazardBigCategoryOptions: HAZARD_BIG_CATEGORY_OPTIONS,
    hazardAssessmentOptions: HAZARD_ASSESSMENT_OPTIONS,
    hazardCascadeOptions: { ...EMPTY_HAZARD_CASCADE_OPTIONS },
    pickerIndexes: {
      dedicated_line_category: 0,
      protection_level: 0,
      hazard_category_1: 0,
      hazard_category_2: 0,
      hazard_category_3: 0,
      hazard_category_4: 0,
      fault_frequency: 0,
    },
    submitting: false,
    uploading: false,
    hazardImageTempPaths: [],
    locationLoading: false,
    locationPickerVisible: false,
    locationOptions: [],
  },

  onLoad() {
    if (!auth.isLoggedIn()) {
      auth.showLoginModal({ content: "登录后才可新建隐患工单，是否前往登录？" });
      return;
    }

    const userInfo = auth.getUserInfo?.() || {};
    this.setData({
      form: {
        ...EMPTY_FORM,
        submitter_name: getUserName(userInfo),
        submitter_grid: getUserGrid(userInfo),
        submitter_contact: getUserContact(userInfo),
      },
    });
  },

  handleBack() {
    wx.navigateBack();
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field || !Object.prototype.hasOwnProperty.call(EMPTY_FORM, field)) return;
    if (field === "submitter_grid") return;
    this.setData({ [`form.${field}`]: e.detail.value });
  },

  onCustomerPickerChange(e) {
    const field = e.currentTarget.dataset.field;
    const fieldConfig = CUSTOMER_FIELDS.find((item) => item.key === field);
    if (!fieldConfig?.options) return;
    const index = Number(e.detail.value) || 0;
    const value = fieldConfig.options[index] || "";
    this.setData({
      [`pickerIndexes.${field}`]: index,
      [`form.${field}`]: value,
    });
  },

  onHazardBigCategoryChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    const previousValue = String(this.data.form?.hazard_big_category || "");
    const selectedValue = values.find((value) => value !== previousValue) || values[0] || "";
    this.setData({
      "form.hazard_big_category": selectedValue,
      hazardBigCategoryOptions: HAZARD_BIG_CATEGORY_OPTIONS.map((item) => ({
        ...item,
        checked: item.value === selectedValue,
      })),
    });
  },

  onHazardAssessmentChange(e) {
    const values = Array.isArray(e.detail.value) ? e.detail.value : [];
    const previousValue = String(this.data.form?.hazard_assessment || "");
    const selectedValue = values.find((value) => value !== previousValue) || values[0] || "";
    this.setData({
      "form.hazard_assessment": selectedValue,
      hazardAssessmentOptions: HAZARD_ASSESSMENT_OPTIONS.map((item) => ({
        ...item,
        checked: item.value === selectedValue,
      })),
    });
  },

  onBudgetCostChange(e) {
    const selectedValue = String(e.detail.value) === "true";
    this.setData({
      "form.need_budget_cost": selectedValue,
      budgetCostOptions: BUDGET_COST_OPTIONS.map((item) => ({
        ...item,
        checked: item.value === selectedValue,
      })),
    });
  },

  onHazardPickerChange(e) {
    const field = e.currentTarget.dataset.field;
    const fieldConfig = HAZARD_FIELDS.find((item) => item.key === field);
    const options = fieldConfig?.options || this.data.hazardCascadeOptions?.[field] || [];
    if (!options.length) return;
    const index = Number(e.detail.value) || 0;
    const value = options[index] || "";

    if (field === "hazard_category_1") {
      this.setData(
        {
          "pickerIndexes.hazard_category_1": index,
          "form.hazard_category_1": value,
          "form.hazard_category_2": "",
          "form.hazard_category_3": "",
          "form.hazard_category_4": "",
          "pickerIndexes.hazard_category_2": 0,
          "pickerIndexes.hazard_category_3": 0,
          "pickerIndexes.hazard_category_4": 0,
        },
        () => this.settleHazardCascade()
      );
      return;
    }

    if (field === "hazard_category_2") {
      this.setData(
        {
          "pickerIndexes.hazard_category_2": index,
          "form.hazard_category_2": value,
          "form.hazard_category_3": "",
          "form.hazard_category_4": "",
          "pickerIndexes.hazard_category_3": 0,
          "pickerIndexes.hazard_category_4": 0,
        },
        () => this.settleHazardCascade()
      );
      return;
    }

    if (field === "hazard_category_3") {
      this.setData(
        {
          "pickerIndexes.hazard_category_3": index,
          "form.hazard_category_3": value,
          "form.hazard_category_4": "",
          "pickerIndexes.hazard_category_4": 0,
        },
        () => this.settleHazardCascade()
      );
      return;
    }

    this.setData({
      [`pickerIndexes.${field}`]: index,
      [`form.${field}`]: value,
    });
  },

  // 根据当前已选的一类/二类/三类，逐级自动填充唯一选项，并同步更新各级选项列表。
  settleHazardCascade() {
    const form = this.data.form;
    const category1 = String(form.hazard_category_1 || "");
    let category2 = String(form.hazard_category_2 || "");
    let category3 = String(form.hazard_category_3 || "");

    const category2Options = category1
      ? Object.keys(HAZARD_CASCADE_OPTIONS[category1] || {})
      : [];
    if (category1 && !category2 && category2Options.length === 1) {
      category2 = category2Options[0];
    }

    const category3Options =
      category1 && category2
        ? Object.keys(HAZARD_CASCADE_OPTIONS[category1][category2] || {})
        : [];
    if (category2 && !category3 && category3Options.length === 1) {
      category3 = category3Options[0];
    }

    const category4Options =
      category1 && category2 && category3
        ? HAZARD_CASCADE_OPTIONS[category1][category2][category3] || []
        : [];
    let category4 = String(form.hazard_category_4 || "");
    if (category3 && !category4 && category4Options.length === 1) {
      category4 = category4Options[0];
    }

    this.setData({
      "form.hazard_category_2": category2,
      "form.hazard_category_3": category3,
      "form.hazard_category_4": category4,
      "pickerIndexes.hazard_category_2": category2 ? category2Options.indexOf(category2) : 0,
      "pickerIndexes.hazard_category_3": category3 ? category3Options.indexOf(category3) : 0,
      "pickerIndexes.hazard_category_4": category4 ? category4Options.indexOf(category4) : 0,
      "hazardCascadeOptions.hazard_category_2": category2Options,
      "hazardCascadeOptions.hazard_category_3": category3Options,
      "hazardCascadeOptions.hazard_category_4": category4Options,
    });
  },

  async promptOpenLocationSetting() {
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: "需要位置权限",
        content: "请开启“位置信息”权限后定位隐患位置",
        confirmText: "去开启",
        cancelText: "取消",
        success: (res) => resolve(Boolean(res?.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return false;

    return new Promise((resolve) => {
      wx.openSetting({
        success: (res) => resolve(Boolean(res?.authSetting?.["scope.userLocation"])),
        fail: () => resolve(false),
      });
    });
  },

  async ensureUserLocationPermission() {
    const hasAuth = await new Promise((resolve) => {
      wx.getSetting({
        success: (res) => resolve(res?.authSetting?.["scope.userLocation"]),
        fail: () => resolve(undefined),
      });
    });

    if (hasAuth === true) return true;
    if (hasAuth === false) return this.promptOpenLocationSetting();

    const authorized = await new Promise((resolve) => {
      wx.authorize({
        scope: "scope.userLocation",
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    });
    if (authorized) return true;
    return this.promptOpenLocationSetting();
  },

  onHazardLocationTap() {
    if (this.data.locationLoading) return;

    if (typeof wx.requirePrivacyAuthorize === "function") {
      wx.requirePrivacyAuthorize({
        success: () => this.locateHazardPosition(),
        fail: () => {
          wx.showToast({ title: "请先同意隐私协议后再使用定位", icon: "none" });
        },
      });
      return;
    }

    this.locateHazardPosition();
  },

  async locateHazardPosition() {
    if (this.data.locationLoading) return;
    this.setData({ locationLoading: true });

    try {
      const hasPermission = await this.ensureUserLocationPermission();
      if (!hasPermission) {
        wx.showToast({ title: "未获得位置权限，请授权后重试", icon: "none" });
        return;
      }

      const location = await new Promise((resolve, reject) => {
        wx.getLocation({
          type: "gcj02",
          isHighAccuracy: true,
          highAccuracyExpireTime: 4000,
          success: resolve,
          fail: reject,
        });
      });
      const coordinateText = `${Number(location.latitude).toFixed(6)},${Number(location.longitude).toFixed(6)}`;
      try {
        const result = await fetchNearbyOptions(location, {
          radius: 100,
          pageSize: 20,
        });
        const { currentOption, poiOptions } = result || {};
        const options = [];
        if (currentOption) {
          options.push({
            ...currentOption,
            id: "current",
            distanceText: "当前位置",
            value: currentOption.address || currentOption.name || coordinateText,
          });
        }
        (Array.isArray(poiOptions) ? poiOptions : []).forEach((item, index) => {
          options.push({
            ...item,
            id: `poi-${index}`,
            distanceText: item.distance > 0 ? `${Math.round(item.distance)}m` : "",
            value: item.name || item.address || coordinateText,
          });
        });
        if (!options.length) {
          this.setData({ "form.hazard_location": coordinateText });
          wx.showToast({ title: "定位成功", icon: "success" });
          return;
        }
        this.setData({ locationOptions: options, locationPickerVisible: true });
      } catch (error) {
        // 附近地点获取失败时降级为直接填入坐标，不阻断定位流程。
        console.warn("[YHZZ_new] 获取附近地点失败:", error);
        this.setData({ "form.hazard_location": coordinateText });
        wx.showToast({ title: "定位成功", icon: "success" });
      }
    } catch (error) {
      const message = String(error?.errMsg || error?.message || "");
      console.error("[YHZZ_new] 隐患位置定位失败:", error);
      if (message.includes("cancel")) return;
      if (message.includes("scope is not declared in the privacy agreement")) {
        wx.showModal({
          title: "定位不可用",
          content: "小程序后台《用户隐私保护指引》未声明 getLocation，或最新声明尚未同步到当前运行版本。",
          showCancel: false,
        });
        return;
      }
      if (message.includes("system permission denied")) {
        wx.showToast({ title: "请开启系统定位服务后重试", icon: "none" });
        return;
      }
      wx.showToast({ title: "定位失败，请授权位置权限后重试", icon: "none" });
    } finally {
      this.setData({ locationLoading: false });
    }
  },

  onLocationOptionTap(e) {
    const index = e.currentTarget.dataset.index;
    const option = this.data.locationOptions?.[index];
    if (!option) return;
    this.setData({
      "form.hazard_location": option.value,
      locationPickerVisible: false,
    });
  },

  onLocationPickerClose() {
    this.setData({ locationPickerVisible: false });
  },

  chooseHazardImages() {
    if (this.data.submitting || this.data.uploading) return;
    if (typeof wx.chooseMedia !== "function") {
      wx.showToast({ title: "当前微信版本不支持选择图片", icon: "none" });
      return;
    }

    const currentPaths = this.data.hazardImageTempPaths || [];
    const remainingCount = MAX_HAZARD_IMAGE_COUNT - currentPaths.length;
    if (remainingCount <= 0) {
      wx.showToast({ title: `最多上传${MAX_HAZARD_IMAGE_COUNT}张截图`, icon: "none" });
      return;
    }

    wx.chooseMedia({
      count: remainingCount,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      sizeType: ["compressed"],
      success: (res) => {
        const selectedPaths = (res?.tempFiles || [])
          .map((file) => file?.tempFilePath)
          .filter(Boolean);
        if (!selectedPaths.length) return;
        this.setData({
          hazardImageTempPaths: [...currentPaths, ...selectedPaths].slice(
            0,
            MAX_HAZARD_IMAGE_COUNT,
          ),
        });
      },
      fail: (error) => {
        if (String(error?.errMsg || "").includes("cancel")) return;
        wx.showToast({ title: "选择截图失败", icon: "none" });
      },
    });
  },

  previewHazardImage(e) {
    const paths = this.data.hazardImageTempPaths || [];
    const index = Number(e.currentTarget.dataset.index) || 0;
    if (!paths[index]) return;
    wx.previewImage({ current: paths[index], urls: paths });
  },

  removeHazardImage(e) {
    if (this.data.submitting || this.data.uploading) return;
    const index = Number(e.currentTarget.dataset.index);
    if (!Number.isInteger(index)) return;
    this.setData({
      hazardImageTempPaths: (this.data.hazardImageTempPaths || []).filter(
        (_, itemIndex) => itemIndex !== index,
      ),
    });
  },

  async uploadHazardImages() {
    const paths = this.data.hazardImageTempPaths || [];
    return Promise.all(paths.map(async (filePath, index) => {
      const uploadRes = await uploadFile({
        url: "/yw_yhzz/upload/image",
        filePath,
        name: "file",
      });
      if (uploadRes?.statusCode !== 200 && uploadRes?.statusCode !== 201) {
        throw new Error(
          formatApiError(uploadRes?.data?.detail) || `第${index + 1}张截图上传失败`,
        );
      }
      const imageUrl = String(uploadRes?.data?.url || "").trim();
      if (!imageUrl) {
        throw new Error(`第${index + 1}张截图未返回图片地址`);
      }
      return imageUrl;
    }));
  },

  async onSubmit() {
    if (this.data.submitting || this.data.uploading) return;
    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({ content: "登录后才可新建隐患工单，是否前往登录？" });
      return;
    }

    const form = this.data.form || {};
    const currentUserDepartment = getUserGrid(auth.getUserInfo?.() || {});
    if (!currentUserDepartment) {
      wx.showToast({ title: "未获取到当前用户所在部门", icon: "none" });
      return;
    }
    const customerName = String(form.customer_name || "").trim();
    const hazardCause = String(form.hazard_cause || "").trim();
    if (!customerName) {
      wx.showToast({ title: "请填写客户名称", icon: "none" });
      return;
    }
    if (!hazardCause) {
      wx.showToast({ title: "请填写隐患问题原因", icon: "none" });
      return;
    }

    const payload = Object.keys(EMPTY_FORM).reduce((result, field) => {
      if (field === "need_budget_cost") {
        return typeof form[field] === "boolean"
          ? { ...result, [field]: form[field] }
          : result;
      }
      const value = String(form[field] || "").trim();
      return value ? { ...result, [field]: value } : result;
    }, {});
    payload.submitter_grid = currentUserDepartment;
    payload.is_resolved = 0;

    const hasHazardImages = (this.data.hazardImageTempPaths || []).length > 0;
    this.setData({ submitting: true, uploading: hasHazardImages });
    try {
      if (hasHazardImages) {
        const imageUrls = await this.uploadHazardImages();
        payload.hazard_image_paths = JSON.stringify(imageUrls);
        this.setData({ uploading: false });
      }
      const res = await request({
        url: "/yw_yhzz/",
        method: "POST",
        data: payload,
      });
      if (res?.statusCode === 200 || res?.statusCode === 201) {
        wx.setStorageSync("yhzz_store_need_refresh", true);
        wx.showToast({ title: "新建成功", icon: "success" });
        setTimeout(() => wx.navigateBack(), 700);
        return;
      }
      wx.showToast({
        title: formatApiError(res?.data?.detail) || "新建失败",
        icon: "none",
      });
    } catch (error) {
      console.error("[YHZZ_new] 新建隐患工单失败:", error);
      wx.showToast({
        title: String(error?.message || "网络错误，请稍后重试"),
        icon: "none",
      });
    } finally {
      this.setData({ submitting: false, uploading: false });
    }
  },
});
