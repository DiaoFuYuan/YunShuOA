const auth = require("../../../../../utils/session/auth");
const { request } = require("../../../../../utils/network/request");
const themeBehavior = require("../../../../../utils/ui/themeBehavior");
const { buildSjxsOperatorsPayload, normalizeExpireDate } = require("../sjxsOperators");
const {
  fetchNearbyOptions,
  searchLocationOptions,
} = require("../../../../../utils/map/mapServices");
const {
  normalizeOptionValues,
  pickFirstFilled,
  normalizeDigitsOnly,
  normalizeDecimalText,
  isIntegerNumberText,
  cloneAlienBusinessMap,
} = require("../opportunityFields");
const {
  buildGroupFieldPayload,
  clearPhotoCheckinFields,
  cloneFormData,
  cloneProductEntries,
  createInitialFormData,
  createProductEntry,
} = require("./utils/form");
const {
  buildLocalBusinessRows,
  formatLocalBusinessTotal,
  getLocalBusinessGroupName,
} = require("./utils/localBusiness");
const {
  buildNearbyReportLocationOptions,
  buildReportLocationPayload,
  calculateGeoDistanceMeters,
  createReportLocationSearchOption,
} = require("./utils/location");
const {
  buildAlienBusinessSummaries,
  buildOpportunityRecordFromApi,
  buildReporterProfileFromUser,
  buildReporterProfileFromUserInfo,
  buildSubmitButtonState,
  getSubmitSuccessMessage,
  getWorkflowStatusText,
  matchesCurrentUserOpportunity,
  normalizeDateTimeText,
  normalizeWorkflowRecords,
  serializeProductTypeNumber,
  shouldShowWorkflowEntry,
  isOpportunityFormLocked,
  isOpportunityPooled,
} = require("./utils/opportunity");
const {
  validateDraftOpportunityForm,
  validateSubmitOpportunityForm,
} = require("./utils/validation");
const {
  buildPhotoCheckinExportSize,
  buildPhotoCheckinWatermarkDisplayLines,
  pickPhotoCheckinLocationText,
} = require("./utils/photoCheckin");
const { setCachedGroupName, setCachedOpportunityGroupPatch } = require("../groupNameCache");

const { extractApiErrorMessage } = require("../opportunityError");
const {
  readLocalDraftOpportunityItems,
  writeLocalDraftOpportunityItems,
  removeLocalDraftOpportunity,
  findLocalDraftOpportunity,
} = require("../opportunityDrafts");
const Toast = require("../toast");

const PHOTO_CHECKIN_CANVAS_ID = "photoCheckinCanvas";
const LIST_PAGE_URL = "/pages/app/jk/SJXS/SJLB/index";
const THIRD_PARTY_OPERATOR_VALUE = "三方运营商";
const REPORT_LOCATION_MAX_DISTANCE = 2000;
const REPORT_LOCATION_MAX_ACCURACY = 500;
const REPORT_LOCATION_NEARBY_RADIUS = 1000;
const BASE_INFO_FIELD_KEYS = new Set([
  "group_type",
  "specific_industry",
  "specific_scene",
  "group_code",
  "ownership_type",
  "member_count",
]);

function padNumber(value, length = 2) {
  return String(value).padStart(length, "0");
}

function normalizeThirdPartyOperatorName(value) {
  return String(value || "").trim();
}

function buildResolvedGroupFieldPayload(formData, groupCodeMode, localBusinessGroupName) {
  if (groupCodeMode === "陌拜") {
    return buildGroupFieldPayload(formData, groupCodeMode);
  }

  return buildGroupFieldPayload(
    {
      ...formData,
      group_name: formData?.group_name || localBusinessGroupName,
    },
    groupCodeMode,
  );
}

function buildClosedGroupCodeUpdatePayload(formData, groupCodeMode) {
  if (groupCodeMode === "陌拜") {
    return buildGroupFieldPayload(formData, groupCodeMode);
  }

  return {
    group_code: String(formData?.group_code || "").trim(),
    group_name: String(formData?.group_name || "").trim(),
  };
}

function isClosedGroupCodeEditable(data = {}) {
  return Boolean(
    data.closedGroupCodeEditable ||
      (data.editingOpportunityClosed && data.formLocked),
  );
}

function shouldPreserveClosedGroupName(data = {}) {
  return (
    isClosedGroupCodeEditable(data) &&
    Boolean(String(data.formData?.group_name || "").trim())
  );
}

function isClosedGroupCodeInputKey(key) {
  return key === "group_code" || key === "group_name";
}

function getGroupCodeQuerySubmitMessage({
  groupCodeMode = "",
  formData = {},
  editingOpportunityId = "",
  localBusinessQueryLoading = false,
  localBusinessQueriedGroupCode = "",
  localBusinessQueryMessage = "",
} = {}) {
  if (editingOpportunityId || groupCodeMode === "陌拜") return "";

  const groupCode = String(formData.group_code || "").trim();
  if (!groupCode) return "";
  if (localBusinessQueryLoading) return "集团编码正在查询，请稍后提交";

  const queriedGroupCode = String(localBusinessQueriedGroupCode || "").trim();
  const queryMessage = String(localBusinessQueryMessage || "").trim();
  if (queryMessage.includes("已变更")) return "集团编码已变更，请先重新查询";
  if (queryMessage.includes("查询失败")) {
    return "请先查询到有效集团编码";
  }
  if (queriedGroupCode && queriedGroupCode !== groupCode) {
    return "集团编码已变更，请先重新查询";
  }

  return "";
}

function getSelectedAlienOperatorOptions(selectedOperators, thirdPartyOperatorName = "") {
  const selectedSet = new Set(normalizeOptionValues(selectedOperators));
  return ALIEN_OPERATOR_OPTIONS.filter((item) => selectedSet.has(item.value)).map((item) => {
    if (item.value !== THIRD_PARTY_OPERATOR_VALUE) return item;
    const nextLabel = normalizeThirdPartyOperatorName(thirdPartyOperatorName) || item.label;
    return {
      ...item,
      label: nextLabel,
      submitValue: normalizeThirdPartyOperatorName(thirdPartyOperatorName) || item.value,
    };
  });
}

function createAlienBusinessDetail(source = {}) {
  return {
    handling_path: String(source.handling_path || "").trim(),
    business_price:
      source.business_price === undefined || source.business_price === null
        ? ""
        : String(source.business_price).trim(),
    contract_expire: normalizeExpireDate(source.contract_expire),
  };
}

function normalizeAlienBusinessDetailByOperator(source) {
  const nextMap = {};
  Object.keys(source || {}).forEach((operator) => {
    const businessDetailMap = source[operator];
    const nextBusinessDetailMap = {};
    Object.keys(businessDetailMap || {}).forEach((business) => {
      const normalizedBusiness = String(business || "").trim();
      if (!normalizedBusiness) return;
      nextBusinessDetailMap[normalizedBusiness] = createAlienBusinessDetail(businessDetailMap[business]);
    });
    nextMap[operator] = nextBusinessDetailMap;
  });
  return nextMap;
}

function buildAlienBusinessDetailRows(activeOperator, byOperator, detailByOperator) {
  const businesses = normalizeOptionValues(byOperator?.[activeOperator]);
  const operatorDetails = detailByOperator?.[activeOperator] || {};
  return businesses.map((business) => {
    const detail = createAlienBusinessDetail(operatorDetails[business]);
    return {
      business,
      handling_path: detail.handling_path,
      business_price: detail.business_price,
      contract_expire: detail.contract_expire,
    };
  });
}

function formatDateTimeForSubmit(date = new Date()) {
  return [
    [
      date.getFullYear(),
      padNumber(date.getMonth() + 1),
      padNumber(date.getDate()),
    ].join("-"),
    [
      padNumber(date.getHours()),
      padNumber(date.getMinutes()),
      padNumber(date.getSeconds()),
    ].join(":"),
  ].join(" ");
}

function toFiniteNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

// 常量定义
const GROUP_TYPE_OPTIONS = [
  { label: "战客", value: "战客" },
  { label: "商客", value: "商客" },
];

const INDUSTRY_OPTIONS = {
  战客: [
    { label: "党政", value: "党政" },
    { label: "能源", value: "能源" },
    { label: "教育", value: "教育" },
    { label: "制造", value: "制造" },
    { label: "农业文宣", value: "农业文宣" },
    { label: "住建", value: "住建" },
    { label: "医卫", value: "医卫" },
    { label: "交通", value: "交通" },
    { label: "连锁", value: "连锁" },
    { label: "银行", value: "银行" },
    { label: "互联网", value: "互联网" },
    { label: "证券保险", value: "证券保险" },
    { label: "融合创新", value: "融合创新" },
  ],
  商客: [
    { label: "楼宇", value: "楼宇" },
    { label: "园区", value: "园区" },
    { label: "底商", value: "底商" },
    { label: "连锁", value: "连锁" },
    { label: "酒店", value: "酒店" },
    { label: "其它", value: "其它" },
  ],
};

// 模拟场景数据 (根据区县 -> 场景)
const OWNERSHIP_TYPE_OPTIONS = [
  { label: "法人", value: "法人" },
  { label: "个体", value: "个体" },
  { label: "其它", value: "其它" },
];

const LOCAL_BUSINESS_OPTIONS = [
  { label: "专线", value: "专线" },
  { label: "FTTO", value: "FTTO" },
  { label: "公有云", value: "公有云" },
  { label: "物联网", value: "物联网" },
  { label: "短彩类", value: "短彩类" },
  { label: "千里眼", value: "千里眼" },
  { label: "IDC", value: "IDC" },
  { label: "未使用本网", value: "未使用本网" },
];

const ALIEN_BUSINESS_OPTIONS = [
  { label: "专线", value: "专线" },
  { label: "宽带类", value: "宽带类" },
  { label: "FTTO", value: "FTTO" },
  { label: "公有云", value: "公有云" },
  { label: "物联网", value: "物联网" },
  { label: "短彩类", value: "短彩类" },
  { label: "千里眼", value: "千里眼" },
  { label: "IDC", value: "IDC" },
];

const ALIEN_OPERATOR_OPTIONS = [
  { label: "电信", value: "电信" },
  { label: "联通", value: "联通" },
  { label: "广电", value: "广电" },
  { label: THIRD_PARTY_OPERATOR_VALUE, value: THIRD_PARTY_OPERATOR_VALUE },
];

const ALIEN_HANDLE_PATH_OPTIONS = [
  { label: "10000号拨打", value: "10000号拨打" },
  { label: "异网客户经理", value: "异网客户经理" },
  { label: "朋友介绍", value: "朋友介绍" },
  { label: "异网营业厅", value: "异网营业厅" },
  { label: "其他", value: "其他" },
];

const PAIN_POINTS_OPTIONS = [
  { label: "网络慢", value: "网络慢", icon: "/static/fontawesome/solid/gauge-high.svg" },
  { label: "资费贵", value: "资费贵", icon: "/static/fontawesome/solid/coins.svg" },
  { label: "服务差", value: "服务差", icon: "/static/fontawesome/solid/headset.svg" },
  { label: "覆盖弱", value: "覆盖弱", icon: "/static/fontawesome/solid/wifi.svg" },
  { label: "故障多", value: "故障多", icon: "/static/fontawesome/solid/screwdriver-wrench.svg" },
  { label: "优惠少", value: "优惠少", icon: "/static/fontawesome/solid/gift.svg" },
];

const POTENTIAL_OPPORTUNITY_OPTIONS = [
  { label: "公有云", value: "公有云", icon: "/static/fontawesome/solid/cloud.svg" },
  { label: "千里眼", value: "千里眼", icon: "/static/fontawesome/solid/mobile-screen.svg" },
  { label: "物联网", value: "物联网", icon: "/static/fontawesome/solid/gear.svg" },
  { label: "专线/宽带类", value: "专线/宽带类", icon: "/static/fontawesome/solid/laptop.svg" },
  { label: "安全服务", value: "安全服务", icon: "/static/fontawesome/solid/shield-halved.svg" },
  { label: "短彩类", value: "短彩类", icon: "/static/fontawesome/solid/comment-dots.svg" },
  { label: "5G定制网", value: "5G定制网", icon: "/static/fontawesome/solid/bullhorn.svg" },
  { label: "IDC机房", value: "IDC机房", icon: "/static/fontawesome/solid/server.svg" },
];

const LOUYU_DATA = {
  园区: [
    "中国射洪市锂电产业园",
    "创新园区4",
    "创新园区（1）",
    "创新园区（2）",
    "创新园区（3）",
    "创新园区（4）",
    "向山园区（1）",
    "向山园区（2）",
    "四川国润食品有限公司（在建企业）",
    "四川大英经济开发区",
    "四川射洪经济开发区",
    "大英经开嘉创产业园",
    "大英经开席家沟片区",
    "大英经开梁家坝大桥园区",
    "大英经开梨子坝片区",
    "大英经开粮油产业园",
    "大英经开金家坝片区",
    "大英绿色油气化工产业园",
    "安居低空经济园区",
    "安居区创新创业孵化园",
    "安居区安东大道工业集中区化工园",
    "安居区工业集中发展区生物食品产业园",
    "安居区工业集中发展演化寺机械工业园",
    "安居省级经济开发区",
    "永兴园区1",
    "洪城新区中小型企业孵化园",
    "玉龙园区(1)",
    "玉龙园区2",
    "玉龙园区（2）",
    "绿然中小企业孵化中心",
    "绿然科技孵化中心",
    "美丰工业园",
    "蓬溪县上游新材料园",
    "蓬溪县上游汽修城",
    "蓬溪县上游电缆园",
    "蓬溪县天福农业博览园",
    "蓬溪县德才门业园",
    "蓬溪县忠孝门业园",
    "蓬溪县金桥工业园（之江新高）",
    "蓬溪鑫和智能家居产业园",
    "银华工业城",
    "高新园区(5)",
    "高新园区(6)",
    "高新园区（1）",
    "高新园区（2）",
    "高新园区（3）",
    "高新园区（4）"
  ],
  楼宇: [
    "万兴商场",
    "万达广场",
    "世纪百盛购物广场",
    "东方时代广场",
    "东汇商业广场",
    "东汇市场",
    "东湖丽景商业体",
    "中农联蓬溪现代农贸城",
    "中央商城",
    "中枢批发城",
    "义乌商贸城",
    "云栖文创科技空间",
    "云辰国际",
    "五彩大世界",
    "仁仁广场",
    "仁里时光",
    "仁里水乡商业楼",
    "众钢家具市场",
    "体育馆家私广场",
    "佳和北城商业楼",
    "供销社大厦",
    "克拉中心",
    "兴源环亚大厦",
    "凯立嘉漫庭",
    "华夏商贸城",
    "卓筒摩可中心",
    "南洋百货",
    "南涪市场",
    "卫星桥农贸市场",
    "双发城市广场",
    "吉祥大厦",
    "名流百货",
    "和谐国际金融中心",
    "国贸大厦",
    "大英县创新创业智造产业孵化中心",
    "大英永逸广场",
    "大英瀚林瑞景商住楼",
    "天亿城市之星",
    "头陀寺广场",
    "威斯特购物广场",
    "射洪万达广场",
    "射洪凯立现代城广场",
    "射洪市新市场",
    "射洪市朝月集",
    "射洪沱牌万锦广场",
    "居然之家",
    "川中商贸中心",
    "川中大市场",
    "帝一江岸",
    "广场大厦",
    "广福大厦",
    "康城国际",
    "建材装饰城",
    "惠利多购物中心",
    "新世纪商业广场",
    "新世纪百货遂宁新都",
    "明星大道木材市场",
    "易上·OCG国际金融中心",
    "朝阳大厦",
    "正黄中心",
    "永逸广场",
    "永逸百货",
    "汇星百货",
    "河东中央广场",
    "河东商务区",
    "河东商贸城",
    "河东美宁美食街商圈",
    "港尚港夜晚经济区",
    "滨海国际",
    "田坝子市场",
    "电商家具市场",
    "盛大商城",
    "紫竹美庭商业楼",
    "维卡国际公馆",
    "维卡国际城",
    "绿地锦华名门商业体",
    "美宁广场",
    "耀安逸综合体",
    "联邻广场",
    "聚信国际",
    "聚信广场",
    "芝溪837诗酒文创街区",
    "荣兴大都会",
    "董家巷夜晚经济区",
    "蓬溪亿联建材家居五金城",
    "蓬溪县芝溪坊",
    "西部唐都",
    "西部机械城",
    "诚信花园射中商城",
    "超强大厦",
    "轩阳大厦",
    "近水楼台商业广场",
    "遂宁万象汇",
    "遂宁喜盈门建材家具生活广场",
    "遂宁巢寓国际服务公寓",
    "遂宁市市民中心",
    "遂宁新市场",
    "遂宁船山区健坤国际五金机电电器广场",
    "遂宁船山区纵横水果批发市场",
    "遂宁船山区车配龙商群",
    "遂宁金融商业中心",
    "金港国际",
    "金茂大市场",
    "金融大厦",
    "金阳商城",
    "金龙市场",
    "银丰国际",
    "银丰国际东方商业中心",
    "锦城国际",
    "隆鑫科技园",
    "风尚名城",
    "鸿瑞财富广场",
    "鼎盛国际商业中心"
  ]
};

Page({
  behaviors: [themeBehavior],

  data: {
    formData: createInitialFormData(),
    viewOptions: [
      { label: "商机列表", value: "list" },
      { label: "商机填报", value: "form" },
    ],
    activeView: "list",
    allOpportunityList: [],
    opportunityList: [],
    opportunityStats: {
      total: 0,
      closed: 0,
      open: 0,
    },
    opportunityLoading: false,
    listSearchKeyword: "",
    listFilter: "all",
    editingOpportunityId: "",
    editingDraftId: "",
    editingOpportunityTitle: "",
    editingOpportunityWorkOrderNo: "",
    editingOpportunityClosed: false,
    editingOpportunityFlowStatus: "",
    editingOpportunityFlowInstanceId: "",
    showWorkflowEntry: false,
    workflowStatusText: "",
    workflowDrawerVisible: false,
    workflowLoading: false,
    workflowRecords: [],
    workflowDetailStatus: "",
    workflowDetailStatusText: "",
    workflowDetailMessage: "",
    pageTitle: "商机填报",
    baseInfoLocked: false,
    submitButtonText: "提交",
    submitButtonDisabled: false,
    formLocked: false,
    closedGroupCodeEditable: false,
    savingClosedGroupCode: false,
    groupCodeMode: "集团编码",
    
    // 选项数据
    localBusinessOptions: LOCAL_BUSINESS_OPTIONS,
    localBusinessGroupName: "",
    localBusinessTotalAmount: "",
    localBusinessRows: [],
    localBusinessQueryLoading: false,
    localBusinessQueriedGroupCode: "",
    localBusinessQueryMatched: false,
    localBusinessQueryMessage: "请输入集团编码后点击",
    alienBusinessOptions: ALIEN_BUSINESS_OPTIONS,
    alienOperatorOptions: ALIEN_OPERATOR_OPTIONS,
    painPointsOptions: PAIN_POINTS_OPTIONS,
    potentialOpportunityOptions: POTENTIAL_OPPORTUNITY_OPTIONS,

    // Picker 状态
    pickerVisible: false,
    pickerTitle: "",
    pickerOptions: [],
    pickerValue: [],
    pickerKey: "",
    
    // 楼园数据
    louyuData: null,
    
    // 搜索相关
    searchVisible: false,
    searchValue: "",
    searchOptions: [],
    originalOptions: [],
    searchLoading: false,
    tencentMapKey: "",
    pendingReportLocation: null,

    activeAlienOperator: "",
    selectedAlienOperatorOptions: [],
    hasThirdPartyOperator: false,
    alienBusinessByOperator: {},
    alienBusinessDetailByOperator: {},
    activeAlienBusinessRows: [],
    alienBusinessSummaries: [],
    defaultAlienContractExpire: "",
    
    businessDetailEditContext: null,
    
    submitting: false,
    savingDraft: false,
    locationLoading: false,
    photoCheckinLoading: false,
    photoCameraVisible: false,
    photoCameraPosition: "front",
    photoCheckinWatermarkLines: [],
    photoCheckinCanvasWidth: 1,
    photoCheckinCanvasHeight: 1,
  },

  onLoad(options = {}) {
    this.pendingOpportunityId = String(options.id || "").trim();
    this.pendingDraftId = String(options.draftId || "").trim();
    this.hasHydratedPendingOpportunity = false;
    this.initUserInfo();
    this.loadLouyuData();
    
    // 获取本地日期
    const now = new Date();
    const currentDate = formatDateTimeForSubmit(now).split(" ")[0];
    
    // 对复选框选项进行长度排序，较短的排前面，确保 3 列布局更美观
    const sortByLength = (a, b) => a.label.length - b.label.length;
    
    this.setData(
      {
        activeView: "form",
        defaultAlienContractExpire: currentDate,
        painPointsOptions: [...this.data.painPointsOptions].sort(sortByLength),
        potentialOpportunityOptions: [...this.data.potentialOpportunityOptions].sort(sortByLength),
        localBusinessOptions: [...this.data.localBusinessOptions].sort(sortByLength),
        alienBusinessOptions: [...this.data.alienBusinessOptions].sort(sortByLength),
        alienOperatorOptions: [...this.data.alienOperatorOptions].sort(sortByLength),
      },
      () => {
        if (!this.pendingOpportunityId) {
          if (this.pendingDraftId) {
            this.applyLocalDraftById(this.pendingDraftId);
          } else {
            this.resetFormForCreate(false);
          }
        }
      },
    );
  },

  onShow() {
    if (this.pendingOpportunityId && !this.hasHydratedPendingOpportunity) {
      this.fetchOpportunityList();
    }
  },

  onHide() {
    this.stopPhotoCheckinWatermarkClock();
  },

  onUnload() {
    this.stopPhotoCheckinWatermarkClock();
  },

  async initUserInfo() {
    try {
      let userInfo = await auth.fetchMe();
      if (!userInfo) {
        userInfo = auth.getUserInfo();
      }

      if (userInfo) {
        const reporterProfile = buildReporterProfileFromUser(userInfo);
        const name = reporterProfile.reporter_name || "未知用户";
        const district = reporterProfile.reporter_district || "市公司";
        const center = reporterProfile.reporter_center || "无";

        this.setData(
          {
            "formData.reporter_name": name,
            "formData.reporter_district": district,
            "formData.reporter_center": center,
          },
          () => {
            this.currentUserProfile = {
              reporter_name: name,
              reporter_district: district,
              reporter_center: center,
              user_id: userInfo?.id || userInfo?.user_id || userInfo?.uid || "",
              login_no: userInfo?.login_no || userInfo?.loginNo || "",
              user_name:
                userInfo?.user_name || userInfo?.username || userInfo?.nick_name || userInfo?.nickname || "",
              phone: userInfo?.phonenumber || userInfo?.phone || "",
            };
            this.fetchOpportunityList();
          },
        );
        this.rawUserInfo = userInfo;
      }
    } catch (e) {
      console.error("获取用户信息失败", e);
      Toast({ context: this, selector: '#t-toast', message: '获取用户信息失败', theme: 'error' });
      this.fetchOpportunityList();
    }
  },

  loadLouyuData() {
    try {
      // 已经将数据直接定义在 LOUYU_DATA 常量中，直接使用
      if (LOUYU_DATA && (LOUYU_DATA['楼宇'] || LOUYU_DATA['园区'])) {
        this.setData({ louyuData: LOUYU_DATA });
        console.log('louyuData 已成功从本地常量加载');
      } else {
        console.warn('LOUYU_DATA 结构可能不正确');
      }
    } catch (e) {
      console.error("加载楼园数据失败:", e);
    }
  },

  handleBack() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack({
        fail: () => {
          wx.redirectTo({ url: LIST_PAGE_URL });
        },
      });
      return;
    }
    wx.redirectTo({ url: LIST_PAGE_URL });
  },

  async fetchAllOpportunityItems() {
    const batchSize = 100;
    const maxPages = 100;

    const fetchPage = async (skip, acc) => {
      if (skip / batchSize >= maxPages) return acc;

      const res = await request({
        url: "/jk_sjxs/",
        method: "GET",
        data: {
          skip,
          limit: batchSize,
        },
      });

      if (res?.statusCode && res.statusCode >= 400) {
        throw res;
      }

      const body = res?.data;
      const pageItems = Array.isArray(body?.items)
        ? body.items
        : Array.isArray(body?.results)
          ? body.results
          : Array.isArray(body?.data)
            ? body.data
            : Array.isArray(body)
              ? body
              : [];

      const nextAcc = [...acc, ...pageItems];
      const totalPages = Number(body?.pages || body?.total_pages || body?.page_count || 0);

      if (Array.isArray(body)) return nextAcc;
      if (totalPages && skip / batchSize + 1 >= totalPages) return nextAcc;
      if (pageItems.length < batchSize) return nextAcc;
      return fetchPage(skip + batchSize, nextAcc);
    };

    return fetchPage(0, []);
  },

  async fetchOpportunityDetail(rowId) {
    const normalizedId = String(rowId || "").trim();
    if (!normalizedId) return null;

    const res = await request({
      url: `/jk_sjxs/${encodeURIComponent(normalizedId)}`,
      method: "GET",
    });

    if (res?.statusCode && res.statusCode >= 400) {
      throw res;
    }

    return res?.data || null;
  },

  applyOpportunityListFilters() {
    const sourceList = Array.isArray(this.data.allOpportunityList)
      ? this.data.allOpportunityList
      : [];
    const keyword = String(this.data.listSearchKeyword || "").trim().toLowerCase();
    const filter = this.data.listFilter || "all";

    const filteredList = sourceList.filter((item) => {
      if (filter === "open" && item.closed) return false;
      if (filter === "closed" && !item.closed) return false;

      if (!keyword) return true;
      const haystack = [
        item?.workOrderNo,
        item?.title,
        item?.summary,
        item?.sceneText,
        item?.groupCode,
        item?.potentialText,
        item?.reporterName,
        item?.updatedAt,
        item?.formSnapshot?.specific_industry,
        item?.formSnapshot?.specific_scene,
        serializeProductTypeNumber(item?.formSnapshot?.product_entries),
      ]
        .map((value) => String(value || "").toLowerCase())
        .join(" ");
      return haystack.includes(keyword);
    });

    const closedCount = sourceList.filter((item) => item.closed).length;

    this.setData({
      opportunityList: filteredList,
      opportunityStats: {
        total: sourceList.length,
        closed: closedCount,
        open: sourceList.length - closedCount,
      },
    });
  },

  async fetchOpportunityList() {
    if (this.data.opportunityLoading) return;
    if (!auth.isLoggedIn()) {
      this.setData({
        allOpportunityList: [],
        opportunityList: [],
        opportunityStats: { total: 0, closed: 0, open: 0 },
      });
      return;
    }

    this.setData({ opportunityLoading: true });

    try {
      const profile = this.currentUserProfile || {
        reporter_name: this.data.formData.reporter_name,
        reporter_district: this.data.formData.reporter_district,
        reporter_center: this.data.formData.reporter_center,
      };
      const items = await this.fetchAllOpportunityItems();
      const myItems = (Array.isArray(items) ? items : []).filter((item) =>
        matchesCurrentUserOpportunity(item, profile),
      );
      const records = myItems
        .map((item) => buildOpportunityRecordFromApi(item, profile))
        .filter(Boolean)
        .sort((left, right) => {
          const leftTime = pickFirstFilled(left?.updatedAt, left?.rawItem?.updated_at, left?.rawItem?.created_at);
          const rightTime = pickFirstFilled(right?.updatedAt, right?.rawItem?.updated_at, right?.rawItem?.created_at);
          if (leftTime < rightTime) return 1;
          if (leftTime > rightTime) return -1;
          return 0;
        });

      this.setData(
        {
          allOpportunityList: records,
        },
        () => {
          this.applyOpportunityListFilters();
          if (this.pendingOpportunityId && !this.hasHydratedPendingOpportunity) {
            this.hydratePendingOpportunity();
          }
        },
      );
    } catch (error) {
      console.error("SJXS list fetch failed:", error);
      const errorMsg = extractApiErrorMessage(error?.data || error?.message || error);
      Toast({
        context: this,
        selector: "#t-toast",
        message: String(errorMsg || "商机列表加载失败"),
        theme: "error",
      });
      this.setData({
        allOpportunityList: [],
        opportunityList: [],
        opportunityStats: { total: 0, closed: 0, open: 0 },
      });
    } finally {
      this.setData({ opportunityLoading: false });
    }
  },

  resetFormForCreate(shouldSwitchView = true) {
    const reporterProfile = {
      reporter_name: this.data.formData.reporter_name || "",
      reporter_district: this.data.formData.reporter_district || "",
      reporter_center: this.data.formData.reporter_center || "",
    };
    const nextFormData = createInitialFormData();
    nextFormData.reporter_name = reporterProfile.reporter_name;
    nextFormData.reporter_district = reporterProfile.reporter_district;
    nextFormData.reporter_center = reporterProfile.reporter_center;

    const nextState = {
      formData: nextFormData,
      pageTitle: "商机填报",
      editingOpportunityId: "",
      editingDraftId: "",
      editingOpportunityTitle: "",
      editingOpportunityWorkOrderNo: "",
      editingOpportunityClosed: false,
      editingOpportunityFlowStatus: "",
      editingOpportunityFlowInstanceId: "",
      showWorkflowEntry: false,
      workflowStatusText: "",
      workflowDrawerVisible: false,
      workflowLoading: false,
      workflowRecords: [],
      workflowDetailStatus: "",
      workflowDetailStatusText: "",
      workflowDetailMessage: "",
      ...buildSubmitButtonState(false),
      baseInfoLocked: false,
      formLocked: false,
      closedGroupCodeEditable: false,
      savingClosedGroupCode: false,
      groupCodeMode: "集团编码",
      localBusinessGroupName: "",
      localBusinessTotalAmount: "",
      localBusinessRows: [],
      localBusinessQueryLoading: false,
      localBusinessQueriedGroupCode: "",
      localBusinessQueryMatched: false,
      localBusinessQueryMessage: "请输入集团编码后点击",
      activeAlienOperator: "",
      selectedAlienOperatorOptions: [],
      hasThirdPartyOperator: false,
      alienBusinessByOperator: {},
      alienBusinessDetailByOperator: {},
      activeAlienBusinessRows: [],
      alienBusinessSummaries: [],
      businessDetailEditContext: null,
      locationLoading: false,
    };

    if (shouldSwitchView) {
      nextState.activeView = "form";
    }

    this.setData(nextState);
  },

  applyLocalDraftById(draftId) {
    const draft = findLocalDraftOpportunity(draftId);
    if (!draft) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "未找到本地草稿",
        theme: "warning",
      });
      this.resetFormForCreate(false);
      return;
    }

    const formData = cloneFormData(draft.formData || {});
    const selectedOperators = normalizeOptionValues(formData.alien_operator);
    const thirdPartyOperatorName = normalizeThirdPartyOperatorName(
      formData.third_party_operator_name,
    );
    const alienBusinessByOperator = cloneAlienBusinessMap(draft.alienBusinessByOperator);
    const alienBusinessDetailByOperator = normalizeAlienBusinessDetailByOperator(
      draft.alienBusinessDetailByOperator,
    );
    const activeAlienOperator =
      selectedOperators.indexOf(draft.activeAlienOperator) !== -1
        ? draft.activeAlienOperator
        : selectedOperators[0] || "";
    formData.current_alien_business = activeAlienOperator
      ? normalizeOptionValues(alienBusinessByOperator[activeAlienOperator])
      : [];
    const groupCodeMode = formData.group_code === "陌拜" ? "陌拜" : "集团编码";

    this.setData({
      activeView: "form",
      pageTitle: "草稿商机",
      editingOpportunityId: "",
      editingDraftId: draft.id,
      editingOpportunityTitle: draft.title || "本地草稿",
      editingOpportunityWorkOrderNo: "",
      editingOpportunityClosed: false,
      editingOpportunityFlowStatus: "draft",
      editingOpportunityFlowInstanceId: "",
      showWorkflowEntry: false,
      workflowStatusText: "草稿",
      ...buildSubmitButtonState(false),
      baseInfoLocked: false,
      formLocked: false,
      closedGroupCodeEditable: false,
      savingClosedGroupCode: false,
      groupCodeMode,
      formData,
      localBusinessGroupName: "",
      localBusinessTotalAmount: "",
      localBusinessRows: [],
      localBusinessQueryLoading: false,
      localBusinessQueriedGroupCode: "",
      localBusinessQueryMatched: false,
      localBusinessQueryMessage:
        groupCodeMode === "陌拜"
          ? "该集团单位属于新集团客户，暂无业务信息"
          : "请输入集团编码后点击",
      activeAlienOperator,
      selectedAlienOperatorOptions: getSelectedAlienOperatorOptions(selectedOperators, thirdPartyOperatorName),
      hasThirdPartyOperator: selectedOperators.indexOf(THIRD_PARTY_OPERATOR_VALUE) !== -1,
      alienBusinessByOperator,
      alienBusinessDetailByOperator,
      activeAlienBusinessRows: buildAlienBusinessDetailRows(
        activeAlienOperator,
        alienBusinessByOperator,
        alienBusinessDetailByOperator,
      ),
      alienBusinessSummaries: buildAlienBusinessSummaries(
        selectedOperators,
        alienBusinessByOperator,
        thirdPartyOperatorName,
      ),
    });
  },

  applyOpportunityRecord(record) {
    if (!record) return;

    const formData = cloneFormData(record.formSnapshot);
    const creatorProfile = buildReporterProfileFromUserInfo(record.rawItem?.user_info);
    formData.reporter_name = formData.reporter_name || creatorProfile.reporter_name;
    formData.reporter_district = formData.reporter_district || creatorProfile.reporter_district;
    formData.reporter_center = formData.reporter_center || creatorProfile.reporter_center;
    const selectedOperators = normalizeOptionValues(formData.alien_operator);
    const thirdPartyOperatorName = normalizeThirdPartyOperatorName(
      formData.third_party_operator_name,
    );
    const alienBusinessByOperator = cloneAlienBusinessMap(record.alienBusinessByOperator);
    const alienBusinessDetailByOperator = normalizeAlienBusinessDetailByOperator(
      record.alienBusinessDetailByOperator,
    );

    selectedOperators.forEach((operator) => {
      if (!alienBusinessByOperator[operator]) alienBusinessByOperator[operator] = [];
      if (!alienBusinessDetailByOperator[operator]) alienBusinessDetailByOperator[operator] = {};
      normalizeOptionValues(alienBusinessByOperator[operator]).forEach((business) => {
        if (!alienBusinessDetailByOperator[operator][business]) {
          alienBusinessDetailByOperator[operator][business] = createAlienBusinessDetail({
            contract_expire: this.data.defaultAlienContractExpire,
          });
        }
      });
    });

    const activeAlienOperator =
      selectedOperators.indexOf(record.activeAlienOperator) !== -1
        ? record.activeAlienOperator
        : selectedOperators[0] || "";

    formData.current_alien_business = activeAlienOperator
      ? normalizeOptionValues(alienBusinessByOperator[activeAlienOperator])
      : [];
    const isClosed = Boolean(record.closed);
    const flowStatus = String(record.flowStatus || "").trim();
    const flowInstanceId = pickFirstFilled(record.flowInstanceId, record.flow_instance_id);
    const formLocked = isOpportunityFormLocked({ isClosed, flowStatus });
    const isPooled = isOpportunityPooled({ isClosed, flowStatus });
    const groupCodeMode = formData.group_code === "陌拜" ? "陌拜" : "集团编码";
    const showWorkflowEntry = shouldShowWorkflowEntry({ flowInstanceId, flowStatus });
    this.setData({
      activeView: "form",
      pageTitle: "商机管理详情",
      editingOpportunityId: record.id,
      editingDraftId: "",
      editingOpportunityTitle: record.title,
      editingOpportunityWorkOrderNo: record.workOrderNo || "",
      editingOpportunityClosed: isPooled,
      editingOpportunityFlowStatus: flowStatus,
      editingOpportunityFlowInstanceId: flowInstanceId,
      showWorkflowEntry,
      workflowStatusText: getWorkflowStatusText(flowStatus),
      workflowDrawerVisible: false,
      workflowLoading: false,
      workflowRecords: [],
      workflowDetailStatus: flowStatus,
      workflowDetailStatusText: getWorkflowStatusText(flowStatus),
      workflowDetailMessage: "",
      ...buildSubmitButtonState(isPooled),
      baseInfoLocked: true,
      formLocked,
      closedGroupCodeEditable: true,
      savingClosedGroupCode: false,
      groupCodeMode,
      formData,
      localBusinessGroupName: "",
      localBusinessTotalAmount: "",
      localBusinessRows: [],
      localBusinessQueryLoading: false,
      localBusinessQueriedGroupCode:
        groupCodeMode === "集团编码"
          ? String(formData.group_code || "").trim()
          : "",
      localBusinessQueryMatched:
        groupCodeMode === "集团编码" && Boolean(String(formData.group_code || "").trim()),
      localBusinessQueryMessage:
        groupCodeMode === "陌拜"
          ? "该集团单位属于新集团客户，暂无业务信息"
          : "正在查询本网业务...",
      activeAlienOperator,
      selectedAlienOperatorOptions: getSelectedAlienOperatorOptions(selectedOperators, thirdPartyOperatorName),
      hasThirdPartyOperator: selectedOperators.indexOf(THIRD_PARTY_OPERATOR_VALUE) !== -1,
      alienBusinessByOperator,
      alienBusinessDetailByOperator,
      activeAlienBusinessRows: buildAlienBusinessDetailRows(
        activeAlienOperator,
        alienBusinessByOperator,
        alienBusinessDetailByOperator,
      ),
      alienBusinessSummaries: buildAlienBusinessSummaries(
        selectedOperators,
        alienBusinessByOperator,
        thirdPartyOperatorName,
      ),
    }, () => {
      const groupCode = String(formData.group_code || "").trim();
      if (groupCodeMode === "集团编码" && groupCode) {
        this.queryLocalBusinessByGroupCode(groupCode);
      }
    });
  },

  onWorkflowDrawerVisibleChange(e) {
    const visible = Boolean(e?.detail?.visible ?? e?.detail);
    this.setData({ workflowDrawerVisible: visible });
  },

  async handleWorkflowEntryTap() {
    if (!this.data.showWorkflowEntry || !this.data.editingOpportunityFlowInstanceId) return;

    this.setData({
      workflowDrawerVisible: true,
      workflowLoading: true,
      workflowDetailMessage: "",
    });

    try {
      const flowInstanceId = encodeURIComponent(this.data.editingOpportunityFlowInstanceId);
      const res = await request({
        url: `/workflow/instance/${flowInstanceId}`,
        method: "GET",
      });

      if (res.statusCode === 200) {
        const data = res.data && typeof res.data === "object" ? res.data : {};
        const status = String(data.status || this.data.editingOpportunityFlowStatus || "").trim();
        const records = normalizeWorkflowRecords(data.records);
        this.setData({
          workflowLoading: false,
          workflowRecords: records,
          workflowDetailStatus: status,
          workflowDetailStatusText: getWorkflowStatusText(status),
          workflowDetailMessage: records.length ? "" : "暂无审核记录",
        });
        return;
      }

      this.setData({
        workflowLoading: false,
        workflowDetailMessage: extractApiErrorMessage(res?.data) || "审核记录加载失败",
      });
    } catch (error) {
      console.error("SJXS workflow detail exception:", error);
      this.setData({
        workflowLoading: false,
        workflowDetailMessage: "审核记录加载失败",
      });
    }
  },

  async hydratePendingOpportunity() {
    if (!this.pendingOpportunityId || this.hasHydratedPendingOpportunity) return;

    const profile = this.currentUserProfile || {
      reporter_name: this.data.formData.reporter_name,
      reporter_district: this.data.formData.reporter_district,
      reporter_center: this.data.formData.reporter_center,
    };
    let record = null;

    try {
      const detail = await this.fetchOpportunityDetail(this.pendingOpportunityId);
      record = buildOpportunityRecordFromApi(detail, profile);
    } catch (error) {
      console.error("SJXS detail fetch failed:", error);
    }

    if (!record) {
      record = (this.data.allOpportunityList || []).find(
        (item) => item.id === this.pendingOpportunityId,
      );
    }

    if (!record) {
      this.pendingOpportunityId = "";
      Toast({
        context: this,
        selector: "#t-toast",
        message: "未找到对应商机记录",
        theme: "warning",
      });
      setTimeout(() => {
        wx.redirectTo({ url: LIST_PAGE_URL });
      }, 200);
      return;
    }

    this.hasHydratedPendingOpportunity = true;
    this.applyOpportunityRecord(record);
  },

  onHeaderViewChange(e) {
    const nextView = e.currentTarget.dataset.view;
    if (!nextView || nextView === this.data.activeView) return;
    this.setData({ activeView: nextView }, () => {
      if (nextView === "list") {
        this.fetchOpportunityList();
      }
    });
  },

  handleCreateNewOpportunity() {
    this.pendingOpportunityId = "";
    this.hasHydratedPendingOpportunity = false;
    this.resetFormForCreate(false);
  },

  onListSearchInput(e) {
    this.setData(
      {
        listSearchKeyword: e?.detail?.value || "",
      },
      () => {
        this.applyOpportunityListFilters();
      },
    );
  },

  onListSearchClear() {
    this.setData(
      {
        listSearchKeyword: "",
      },
      () => {
        this.applyOpportunityListFilters();
      },
    );
  },

  onListSearchConfirm() {
    this.applyOpportunityListFilters();
  },

  onListFilterChange(e) {
    const filter = e.currentTarget.dataset.filter;
    if (this.data.listFilter === filter) return;
    this.setData({ listFilter: filter }, () => {
      this.applyOpportunityListFilters();
    });
  },

  onOpportunityCardTap(e) {
    const { id } = e.currentTarget.dataset;
    const record = (this.data.opportunityList || []).find((item) => item.id === id);
    if (!record) return;

    if (record.closed) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "该商机已闭环，当前仅支持查看未闭环商机并继续完善",
        theme: "warning",
      });
      return;
    }

    this.applyOpportunityRecord(record);
  },

  onAddProductEntry() {
    if (this.data.formLocked) return;
    this.setData({
      "formData.product_entries": [
        ...(this.data.formData.product_entries || []),
        createProductEntry(),
      ],
    });
  },

  onRemoveProductEntry(e) {
    if (this.data.formLocked) return;
    const { id } = e.currentTarget.dataset;
    this.setData({
      "formData.product_entries": (this.data.formData.product_entries || []).filter(
        (item) => item.id !== id,
      ),
    });
  },

  onProductFieldChange(e) {
    if (this.data.formLocked) return;
    const { id, field } = e.currentTarget.dataset;
    const { value } = e.detail;
    const nextEntries = (this.data.formData.product_entries || []).map((item) => {
      if (item.id !== id) return item;
      return {
        ...item,
        [field]: value,
      };
    });

    this.setData({
      "formData.product_entries": nextEntries,
    });
  },

  async promptOpenLocationSetting() {
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: "需要位置权限",
        content: "请开启“位置信息”权限后继续填写地点",
        confirmText: "去开启",
        cancelText: "取消",
        success: (res) => resolve(Boolean(res?.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return false;

    return new Promise((resolve) => {
      wx.openSetting({
        success: (res) => {
          resolve(Boolean(res?.authSetting?.["scope.userLocation"]));
        },
        fail: () => resolve(false),
      });
    });
  },

  async ensureUserLocationPermission() {
    const hasAuth = await new Promise((resolve) => {
      wx.getSetting({
        success: (res) => {
          resolve(res?.authSetting?.["scope.userLocation"]);
        },
        fail: () => resolve(undefined),
      });
    });

    if (hasAuth === true) return true;
    if (hasAuth === false) return this.promptOpenLocationSetting();

    // WHY: 首次授权和已拒绝授权的处理路径不同，先走 authorize，失败后再引导 openSetting。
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

  handleReportLocationPrivacyAuthorizeFail(error) {
    const message = String(error?.errMsg || error?.message || "");
    if (message.includes("scope is not declared in the privacy agreement")) {
      wx.showModal({
        title: "定位不可用",
        content:
          "小程序后台《用户隐私保护指引》未声明 getLocation，或最新声明尚未同步到当前运行版本。请确认后台已补充声明，并重新上传体验版/提审后重试。",
        showCancel: false,
      });
      return;
    }

    // WHY: 用户拒绝隐私协议时属于可恢复的前置条件，不应误导成定位接口本身异常。
    Toast({
      context: this,
      selector: "#t-toast",
      message: "请先同意隐私协议后再使用定位功能",
      theme: "warning",
    });
  },

  async collectLocationDebugInfo() {
    const accountInfo =
      typeof wx.getAccountInfoSync === "function" ? wx.getAccountInfoSync() : {};
    const miniProgramInfo = accountInfo?.miniProgram || {};
    const locationAuth = await new Promise((resolve) => {
      if (typeof wx.getSetting !== "function") {
        resolve(undefined);
        return;
      }
      wx.getSetting({
        success: (res) => resolve(res?.authSetting?.["scope.userLocation"]),
        fail: () => resolve(undefined),
      });
    });
    const privacySetting = await new Promise((resolve) => {
      if (typeof wx.getPrivacySetting !== "function") {
        resolve(null);
        return;
      }
      wx.getPrivacySetting({
        success: (res) => resolve(res || null),
        fail: () => resolve(null),
      });
    });

    return {
      appId: miniProgramInfo?.appId || "",
      envVersion: miniProgramInfo?.envVersion || "",
      locationAuth,
      privacySetting,
    };
  },

  buildLocationPrivacyDebugContent(debugInfo, error) {
    const locationAuthText =
      debugInfo?.locationAuth === true
        ? "已授权"
        : debugInfo?.locationAuth === false
          ? "已拒绝"
          : "未请求或未知";
    const needAuthorizationText =
      debugInfo?.privacySetting?.needAuthorization === true ? "是" : "否";
    const privacyContractName = debugInfo?.privacySetting?.privacyContractName || "未返回";
    const rawErrorMessage = String(error?.errMsg || error?.message || "未知错误");

    return [
      "小程序后台《用户隐私保护指引》未声明 getLocation，或最新声明尚未同步到当前运行版本。",
      "",
      `AppID：${debugInfo?.appId || "未获取"}`,
      `环境：${debugInfo?.envVersion || "未获取"}`,
      `位置权限：${locationAuthText}`,
      `隐私授权待确认：${needAuthorizationText}`,
      `隐私指引： ${privacyContractName}`,
      `原始错误：${rawErrorMessage}`,
    ].join("\n");
  },

  async openReportLocationSearch(currentLocation, accuracy) {
    const nearbyResult = await fetchNearbyOptions(currentLocation, {
      radius: REPORT_LOCATION_NEARBY_RADIUS,
    });

    // 将公共模块返回的数据转换为页面需要的格式
    const currentOption = createReportLocationSearchOption({
      ...nearbyResult.currentOption,
      distance: 0,
    });
    const poiOptions = (nearbyResult.poiOptions || [])
      .map((item) => createReportLocationSearchOption(item))
      .filter(Boolean);

    const defaultOptions = buildNearbyReportLocationOptions(currentLocation, [
      currentOption,
      ...poiOptions,
    ]);

    this.setData({
      pickerTitle: "选择填写地点",
      pickerKey: "report_location_search",
      searchVisible: true,
      searchValue: "",
      searchOptions: defaultOptions,
      originalOptions: defaultOptions,
      searchLoading: false,
      pendingReportLocation: {
        currentLocation: {
          latitude: currentLocation.latitude,
          longitude: currentLocation.longitude,
        },
        accuracy: accuracy === null ? "" : accuracy,
      },
    });
  },

  applyReportLocationSelection(selectedLocation) {
    const currentLocation = this.data.pendingReportLocation?.currentLocation;
    const accuracy = toFiniteNumber(this.data.pendingReportLocation?.accuracy);
    const distance = calculateGeoDistanceMeters(currentLocation, selectedLocation);
    if (distance === null) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "未获取到有效地点，请重新选择",
        theme: "warning",
      });
      return;
    }
    if (distance > REPORT_LOCATION_MAX_DISTANCE) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "填写地点必须在当前定位2公里范围内",
        theme: "warning",
      });
      return;
    }

    this.setData({
      "formData.report_location_name": selectedLocation.name || "当前位置",
      "formData.report_location_address": selectedLocation.address || "",
      "formData.report_location_latitude": selectedLocation.latitude,
      "formData.report_location_longitude": selectedLocation.longitude,
      "formData.report_location_accuracy": accuracy === null ? "" : accuracy,
      "formData.report_location_distance": distance,
      "formData.report_location_time": formatDateTimeForSubmit(new Date()),
      "formData.report_current_latitude": currentLocation.latitude,
      "formData.report_current_longitude": currentLocation.longitude,
      searchVisible: false,
      searchLoading: false,
      pendingReportLocation: null,
    });
  },

  async onReportLocationTap() {
    if (this.data.formLocked) return;
    if (this.data.locationLoading) return;

    if (typeof wx.requirePrivacyAuthorize === "function") {
      wx.requirePrivacyAuthorize({
        success: () => this.doReportLocation(),
        fail: (error) => this.handleReportLocationPrivacyAuthorizeFail(error),
      });
      return;
    }

    this.doReportLocation();
  },

  async doReportLocation() {
    if (this.data.formLocked) return;
    if (this.data.locationLoading) return;

    this.setData({ locationLoading: true });

    try {
      // WHY: 定位前必须先检查/请求权限，不能在此时开 mask 遮罩，否则系统授权弹窗会被挡住。
      const hasPermission = await this.ensureUserLocationPermission();
      if (!hasPermission) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "未获得位置权限，请授权后重试",
          theme: "warning",
        });
        return;
      }

      const currentLocation = await new Promise((resolve, reject) => {
        wx.getLocation({
          type: "gcj02",
          isHighAccuracy: true,
          highAccuracyExpireTime: 4000,
          success: resolve,
          fail: reject,
        });
      });

      const accuracy = toFiniteNumber(currentLocation?.accuracy);
      if (accuracy !== null && accuracy > REPORT_LOCATION_MAX_ACCURACY) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "当前定位精度较低，请到室外或开启精确定位后重试",
          theme: "warning",
        });
        return;
      }

      await this.openReportLocationSearch(currentLocation, accuracy);
    } catch (error) {
      const message = String(error?.errMsg || error?.message || "");
      if (message.includes("cancel")) return;
      if (message.includes("scope is not declared in the privacy agreement")) {
        const debugInfo = await this.collectLocationDebugInfo();
        console.error("SJXS location privacy declaration mismatch:", {
          debugInfo,
          errMsg: message,
          errno: error?.errno,
        });
        wx.showModal({
          title: "定位不可用",
          content: this.buildLocationPrivacyDebugContent(debugInfo, error),
          showCancel: false,
        });
        return;
      }
      if (
        message.includes("auth deny") ||
        message.includes("not authorized") ||
        message.includes("authorize")
      ) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "定位失败，请授权位置权限后重试",
          theme: "warning",
        });
        return;
      }
      if (message.includes("system permission denied")) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "请开启系统定位服务后重试",
          theme: "warning",
        });
        return;
      }
      Toast({
        context: this,
        selector: "#t-toast",
        message: "定位失败，请授权位置权限后重试",
        theme: "warning",
      });
    } finally {
      this.setData({ locationLoading: false });
    }
  },

  async handlePhotoCheckinTap() {
    if (this.data.formLocked || this.data.photoCheckinLoading) return;
    if (!pickPhotoCheckinLocationText(this.data.formData)) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "请先完成填写地点定位后再拍照打卡",
        theme: "warning",
      });
      return;
    }

    if (typeof wx.requirePrivacyAuthorize === "function") {
      wx.requirePrivacyAuthorize({
        success: () => this.openPhotoCheckinCamera(),
        fail: (error) => this.handleReportLocationPrivacyAuthorizeFail(error),
      });
      return;
    }

    this.openPhotoCheckinCamera();
  },

  openPhotoCheckinCamera() {
    if (this.data.formLocked || this.data.photoCheckinLoading) return;
    const openCamera = () => {
      this.setData(
        {
          photoCameraVisible: true,
          photoCameraPosition: "front",
        },
        () => {
          this.refreshPhotoCheckinWatermarkLines();
          this.startPhotoCheckinWatermarkClock();
        },
      );
    };

    if (typeof wx.authorize === "function") {
      wx.authorize({
        scope: "scope.camera",
        success: openCamera,
        fail: () => {
          Toast({
            context: this,
            selector: "#t-toast",
            message: "无法调用相机，请授权相机权限后重试",
            theme: "warning",
          });
        },
      });
      return;
    }

    openCamera();
  },

  closePhotoCheckinCamera() {
    this.stopPhotoCheckinWatermarkClock();
    this.setData({
      photoCameraVisible: false,
      photoCheckinLoading: false,
    });
  },

  startPhotoCheckinWatermarkClock() {
    this.stopPhotoCheckinWatermarkClock();
    this.photoCheckinWatermarkTimer = setInterval(() => {
      if (this.data.photoCameraVisible) {
        this.refreshPhotoCheckinWatermarkLines();
      }
    }, 1000);
  },

  stopPhotoCheckinWatermarkClock() {
    if (this.photoCheckinWatermarkTimer) {
      clearInterval(this.photoCheckinWatermarkTimer);
      this.photoCheckinWatermarkTimer = null;
    }
  },

  getPhotoCheckinReporterPhone() {
    return (
      this.currentUserProfile?.phone ||
      this.rawUserInfo?.phonenumber ||
      this.rawUserInfo?.phone ||
      ""
    );
  },

  refreshPhotoCheckinWatermarkLines() {
    const photoTimeText = formatDateTimeForSubmit(new Date());
    const locationText = pickPhotoCheckinLocationText(this.data.formData);
    this.setData({
      photoCheckinWatermarkLines: buildPhotoCheckinWatermarkDisplayLines(
        {
          reporterName: this.data.formData.reporter_name,
          reporterPhone: this.getPhotoCheckinReporterPhone(),
          photoTimeText,
          locationText,
        },
        { maxCharsPerLine: 18 },
      ),
    });
  },

  async handlePhotoCheckinCapture() {
    if (this.data.formLocked || this.data.photoCheckinLoading) return;

    this.setData({ photoCheckinLoading: true });

    try {
      const cameraContext = wx.createCameraContext();
      const takeResult = await new Promise((resolve, reject) => {
        cameraContext.takePhoto({
          quality: "normal",
          success: resolve,
          fail: reject,
        });
      });
      const photoPath = takeResult?.tempImagePath || "";
      if (!photoPath) return;

      const photoTimeText = formatDateTimeForSubmit(new Date());
      const locationText = pickPhotoCheckinLocationText(this.data.formData);
      const watermarkedPath = await this.createPhotoCheckinWatermarkImage({
        photoPath,
        photoTimeText,
        locationText,
      });

      this.setData({
        "formData.photo_checkin_temp_path": watermarkedPath || photoPath,
        "formData.photo_checkin_time": photoTimeText,
        "formData.photo_checkin_location_text": locationText || "未知地点",
        photoCameraVisible: false,
      });
      this.stopPhotoCheckinWatermarkClock();
    } catch (error) {
      const message = String(error?.errMsg || error?.message || "");
      Toast({
        context: this,
        selector: "#t-toast",
        message: message.includes("auth deny") || message.includes("authorize")
          ? "无法调用相机，请授权相机权限后重试"
          : "拍照失败，请稍后重试",
        theme: "warning",
      });
    } finally {
      this.setData({ photoCheckinLoading: false });
    }
  },

  handlePhotoCheckinPreviewTap() {
    const path = this.data.formData.photo_checkin_temp_path;
    if (!path) return;
    wx.previewImage({
      current: path,
      urls: [path],
    });
  },

  handlePhotoCheckinDeleteTap() {
    if (this.data.formLocked || this.data.photoCheckinLoading) return;
    this.setData({
      formData: clearPhotoCheckinFields(this.data.formData),
    });
  },

  onPhotoCameraError(error) {
    console.error("SJXS camera error:", error);
    Toast({
      context: this,
      selector: "#t-toast",
      message: "相机不可用，请检查相机权限",
      theme: "warning",
    });
    this.closePhotoCheckinCamera();
  },

  async createPhotoCheckinWatermarkImage({ photoPath, photoTimeText, locationText }) {
    const imageInfo = await new Promise((resolve, reject) => {
      wx.getImageInfo({
        src: photoPath,
        success: resolve,
        fail: reject,
      });
    });
    const exportSize = buildPhotoCheckinExportSize({
      width: imageInfo.width,
      height: imageInfo.height,
    });
    const width = exportSize.width;
    const height = exportSize.height;
    const padding = Math.max(24, Math.round(width * 0.025));
    const fontSize = Math.max(24, Math.round(width * 0.026));
    const maxCharsPerLine = Math.max(12, Math.floor((width - padding * 2) / fontSize));
    const lines = buildPhotoCheckinWatermarkDisplayLines(
      {
        reporterName: this.data.formData.reporter_name,
        reporterPhone: this.getPhotoCheckinReporterPhone(),
        photoTimeText,
        locationText,
      },
      { maxCharsPerLine },
    );

    this.setData({
      photoCheckinCanvasWidth: width,
      photoCheckinCanvasHeight: height,
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    const ctx = wx.createCanvasContext(PHOTO_CHECKIN_CANVAS_ID, this);
    ctx.drawImage(photoPath, 0, 0, width, height);

    const lineHeight = Math.round(fontSize * 1.45);
    const textTop = height - padding - lineHeight * lines.length;
    ctx.setFontSize(fontSize);
    lines.forEach((line, index) => {
      const y = textTop + lineHeight * (index + 0.72);
      ctx.setFillStyle("rgba(0, 0, 0, 0.46)");
      ctx.fillText(line, padding + 2, y + 2);
      ctx.setFillStyle("rgba(255, 255, 255, 0.88)");
      ctx.fillText(line, padding, y);
    });

    await new Promise((resolve) => ctx.draw(false, resolve));

    return new Promise((resolve, reject) => {
      wx.canvasToTempFilePath(
        {
          canvasId: PHOTO_CHECKIN_CANVAS_ID,
          width,
          height,
          destWidth: width,
          destHeight: height,
          fileType: "jpg",
          quality: 0.82,
          success: (res) => resolve(res.tempFilePath),
          fail: reject,
        },
        this,
      );
    });
  },

  // 处理 Picker 点击
  onPickerClick(e) {
    if (this.data.formLocked) return;

    const { key } = e.currentTarget.dataset;
    if (this.data.baseInfoLocked && BASE_INFO_FIELD_KEYS.has(key)) return;
    let options = [];
    let title = "";
    const currentValue = this.data.formData[key] ? [this.data.formData[key]] : [];

    if (key === "group_type") {
      options = GROUP_TYPE_OPTIONS;
      title = "选择集团类型";
    } else if (key === "specific_industry") {
      if (!this.data.formData.group_type) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "请先选择集团类型",
          theme: "warning",
        });
        return;
      }
      options = INDUSTRY_OPTIONS[this.data.formData.group_type] || [];
      title = "选择具体行业";
    } else if (key === "ownership_type") {
      options = OWNERSHIP_TYPE_OPTIONS;
      title = "选择所属类型";
    } else if (key === "alien_handle_path") {
      options = ALIEN_HANDLE_PATH_OPTIONS;
      title = "选择异网办理路径";
    } else if (key === "specific_scene") {
      // 如果是楼宇或园区，显示带搜索功能的弹窗
      const { group_type, specific_industry } = this.data.formData;
      
      console.log('当前表单状态:', { group_type, specific_industry });
      console.log('楼园数据池:', this.data.louyuData);

      if (group_type === "商客" && (specific_industry === "楼宇" || specific_industry === "园区")) {
        const data = this.data.louyuData ? (this.data.louyuData[specific_industry] || []) : [];
        
        console.log(`获取到的${specific_industry}列表:`, data);

        if (data.length === 0) {
          Toast({
            context: this,
            selector: "#t-toast",
            message: `暂无${specific_industry}数据`,
            theme: "warning",
          });
          return;
        }
        
        const optionsData = data.map((item) => ({ label: item, value: item }));
        this.setData({
          searchVisible: true,
          searchValue: "",
          searchOptions: optionsData,
          originalOptions: optionsData,
          pickerTitle: `选择${specific_industry}`,
          pickerKey: key,
          pickerValue: currentValue
        });
        return; // 不走常规 Picker
      }
      // 其它情况不需要弹窗，wxml 会处理为 input
      return;
    } else {
      return;
    }

    this.setData({
      pickerVisible: true,
      pickerOptions: options,
      pickerTitle: title,
      pickerKey: key,
      pickerValue: currentValue,
    });
  },

  onPickerChange(e) {
    if (this.data.formLocked) {
      this.setData({ pickerVisible: false });
      return;
    }

    const { value, label } = e.detail;
    const key = this.data.pickerKey;
    if (this.data.baseInfoLocked && BASE_INFO_FIELD_KEYS.has(key)) {
      this.setData({ pickerVisible: false, searchVisible: false });
      return;
    }
    const selectedValue = value[0];
    const selectedLabel = label[0];

    console.log(`Picker 选择变更 [${key}]:`, { selectedValue, selectedLabel });

    if (key === "business_detail_handling_path") {
      const context = this.data.businessDetailEditContext || {};
      const activeOperator = this.data.activeAlienOperator || "";
      const business = String(context.business || "").trim();
      const nextDetailByOperator = normalizeAlienBusinessDetailByOperator(
        this.data.alienBusinessDetailByOperator,
      );
      if (!nextDetailByOperator[activeOperator]) nextDetailByOperator[activeOperator] = {};
      nextDetailByOperator[activeOperator][business] = createAlienBusinessDetail({
        ...nextDetailByOperator[activeOperator][business],
        handling_path: selectedValue,
      });
      this.setData({
        alienBusinessDetailByOperator: nextDetailByOperator,
        activeAlienBusinessRows: buildAlienBusinessDetailRows(
          activeOperator,
          this.data.alienBusinessByOperator,
          nextDetailByOperator,
        ),
        pickerVisible: false,
        businessDetailEditContext: null,
      });
    } else {
      this.setData({
        [`formData.${key}`]: selectedValue,
        pickerVisible: false
      });
    }

    // 联动逻辑
    if (key === "group_type") {
      this.setData({
        "formData.specific_industry": "",
        "formData.specific_scene": ""
      });
    } else if (key === "specific_industry") {
      this.setData({
        "formData.specific_scene": ""
      });
    }
  },

  onPickerCancel() {
    this.setData({ pickerVisible: false, businessDetailEditContext: null });
  },

  onAlienOperatorTabTap(e) {
    if (this.data.formLocked) return;

    const nextOperator = e.currentTarget.dataset.value || "";
    if (!nextOperator) return;
    if ((this.data.formData.alien_operator || []).indexOf(nextOperator) === -1) return;

    const prevOperator = this.data.activeAlienOperator || "";
    const businessByOperator = { ...(this.data.alienBusinessByOperator || {}) };
    const detailByOperator = normalizeAlienBusinessDetailByOperator(this.data.alienBusinessDetailByOperator);

    if (prevOperator) {
      businessByOperator[prevOperator] = normalizeOptionValues(
        this.data.formData.current_alien_business || [],
      );
    }

    const nextAlienBusiness = normalizeOptionValues(
      businessByOperator[nextOperator],
    );

    this.setData({
      activeAlienOperator: nextOperator,
      alienBusinessByOperator: businessByOperator,
      alienBusinessDetailByOperator: detailByOperator,
      activeAlienBusinessRows: buildAlienBusinessDetailRows(
        nextOperator,
        businessByOperator,
        detailByOperator,
      ),
      "formData.current_alien_business": nextAlienBusiness,
    });
  },

  onColumnChange(e) {
    console.log("picker pick:", e.detail);
  },

  // 搜索相关方法
  async onSearchChange(e) {
    if (this.data.formLocked) return;

    const { value } = e.detail;
    if (this.data.pickerKey === "report_location_search") {
      const currentLocation = this.data.pendingReportLocation?.currentLocation;
      if (!currentLocation) return;

      const trimmedKeyword = String(value || "").trim();
      if (!trimmedKeyword) {
        this.setData({
          searchValue: "",
          searchOptions: this.data.originalOptions,
          searchLoading: false,
        });
        return;
      }

      this.setData({
        searchValue: trimmedKeyword,
        searchLoading: true,
      });

      try {
        const searchResult = await searchLocationOptions(trimmedKeyword, currentLocation);

        // 将公共模块返回的数据转换为页面需要的格式
        const searchOptions = buildNearbyReportLocationOptions(
          currentLocation,
          searchResult.map((item) => createReportLocationSearchOption(item)).filter(Boolean),
        );

        this.setData({ searchOptions });
      } catch (error) {
        console.error("搜索腾讯地点失败:", error);
        Toast({
          context: this,
          selector: "#t-toast",
          message: "地点搜索失败，请稍后重试",
          theme: "warning",
        });
        this.setData({ searchOptions: [] });
      } finally {
        this.setData({ searchLoading: false });
      }
      return;
    }

    const { originalOptions } = this.data;
    
    // 模糊匹配
    const filteredOptions = originalOptions.filter((item) =>
      item.label.toLowerCase().includes(value.toLowerCase())
    );

    this.setData({
      searchValue: value,
      searchOptions: filteredOptions
    });
  },

  onSearchClear() {
    if (this.data.formLocked) return;

    if (this.data.pickerKey === "report_location_search") {
      this.setData({
        searchValue: "",
        searchOptions: this.data.originalOptions,
        searchLoading: false,
      });
      return;
    }

    this.setData({
      searchValue: "",
      searchOptions: this.data.originalOptions
    });
  },

  async onSearchSelect(e) {
    if (this.data.formLocked) {
      this.setData({ searchVisible: false });
      return;
    }

    if (this.data.pickerKey === "report_location_search") {
      const index = Number(e.currentTarget.dataset.index);
      const selectedLocation = this.data.searchOptions[index];
      if (!selectedLocation) return;
      this.applyReportLocationSelection(selectedLocation);
      return;
    }

    const { value } = e.currentTarget.dataset;
    const key = this.data.pickerKey;
    
    this.setData({
      [`formData.${key}`]: value,
      searchVisible: false
    });
    
    console.log(`搜索选择变更 [${key}]:`, value);
  },

  onSearchCancel() {
    this.setData({
      searchVisible: false,
      searchLoading: false,
      pendingReportLocation:
        this.data.pickerKey === "report_location_search" ? null : this.data.pendingReportLocation,
    });
  },

  onSearchVisibleChange(e) {
    const visible = Boolean(e.detail?.visible);
    this.setData({ searchVisible: visible });
  },

  noop() {},

  onBusinessDetailHandlePathTap(e) {
    if (this.data.formLocked) return;

    const business = String(e.currentTarget.dataset.business || "").trim();
    if (!business) return;

    this.setData({
      pickerVisible: true,
      pickerTitle: `${business}办理路径`,
      pickerOptions: ALIEN_HANDLE_PATH_OPTIONS,
      pickerValue: [],
      pickerKey: "business_detail_handling_path",
      businessDetailEditContext: {
        business,
        field: "handling_path",
      },
    });
  },

  onBusinessDetailPriceFocus(e) {
    if (this.data.formLocked) return;

    const business = String(e.currentTarget.dataset.business || "").trim();
    if (!business) return;

    this.setData({
      businessDetailEditContext: {
        business,
        field: "business_price",
      },
    });
  },

  onBusinessDetailPriceBlur() {
    const context = this.data.businessDetailEditContext || {};
    if (context.field !== "business_price") return;
    this.setData({ businessDetailEditContext: null });
  },

  // 处理日期选择
  onDatePickerChange(e) {
    const { operator: activeOperator, business } = e.currentTarget.dataset;
    if (this.data.formLocked || !activeOperator || !business) return;

    const { value } = e.detail;
    const nextDetailByOperator = normalizeAlienBusinessDetailByOperator(
      this.data.alienBusinessDetailByOperator,
    );
    if (!nextDetailByOperator[activeOperator]) nextDetailByOperator[activeOperator] = {};
    nextDetailByOperator[activeOperator][business] = createAlienBusinessDetail({
      ...nextDetailByOperator[activeOperator][business],
      contract_expire: value,
    });
    this.setData({
      alienBusinessDetailByOperator: nextDetailByOperator,
      activeAlienBusinessRows: buildAlienBusinessDetailRows(
        activeOperator,
        this.data.alienBusinessByOperator,
        nextDetailByOperator,
      ),
    });
  },

  // 处理输入框变更
  onInputChange(e) {
    const { key } = e.currentTarget.dataset;
    const closedGroupCodeEditable = isClosedGroupCodeEditable(this.data);
    if (this.data.formLocked && !(closedGroupCodeEditable && isClosedGroupCodeInputKey(key))) {
      return;
    }
    if (
      this.data.baseInfoLocked &&
      BASE_INFO_FIELD_KEYS.has(key) &&
      !(closedGroupCodeEditable && isClosedGroupCodeInputKey(key))
    ) {
      return;
    }
    const { value } = e.detail;

    if (key === "member_count") {
      this.setData({ [`formData.${key}`]: normalizeDigitsOnly(value) });
      return;
    }

    if (key === "opportunity_amount") {
      this.setData({ [`formData.${key}`]: normalizeDecimalText(value) });
      return;
    }

    if (key === "third_party_operator_name") {
      const nextName = normalizeThirdPartyOperatorName(value);
      this.setData({
        [`formData.${key}`]: value,
        selectedAlienOperatorOptions: getSelectedAlienOperatorOptions(
          this.data.formData.alien_operator,
          nextName,
        ),
        alienBusinessSummaries: buildAlienBusinessSummaries(
          this.data.formData.alien_operator,
          this.data.alienBusinessByOperator,
          nextName,
        ),
      });
      return;
    }

    if (key === "business_detail_price") {
      const activeOperator = this.data.activeAlienOperator || "";
      const business = String(e.currentTarget.dataset.business || "").trim();
      const nextDetailByOperator = normalizeAlienBusinessDetailByOperator(
        this.data.alienBusinessDetailByOperator,
      );
      if (!nextDetailByOperator[activeOperator]) nextDetailByOperator[activeOperator] = {};
      nextDetailByOperator[activeOperator][business] = createAlienBusinessDetail({
        ...nextDetailByOperator[activeOperator][business],
        business_price: value,
      });
      this.setData({
        alienBusinessDetailByOperator: nextDetailByOperator,
        activeAlienBusinessRows: buildAlienBusinessDetailRows(
          activeOperator,
          this.data.alienBusinessByOperator,
          nextDetailByOperator,
        ),
      });
      return;
    }

    if (key === "group_code") {
      const nextGroupCode =
        this.data.groupCodeMode === "陌拜" ? "陌拜" : normalizeDigitsOnly(value);
      this.setData({
        [`formData.${key}`]: nextGroupCode,
        "formData.current_local_business": [],
        localBusinessGroupName: "",
        localBusinessTotalAmount: "",
        localBusinessRows: [],
        localBusinessQueriedGroupCode: "",
        localBusinessQueryMatched: false,
        localBusinessQueryMessage: "集团编码已变更，请点击",
      });
      return;
    }

    this.setData({
      [`formData.${key}`]: value
    });
  },

  onGroupCodeModeTap(e) {
    const closedGroupCodeEditable = isClosedGroupCodeEditable(this.data);
    if (
      ((this.data.baseInfoLocked || this.data.formLocked) && !closedGroupCodeEditable) ||
      this.data.localBusinessQueryLoading
    ) {
      return;
    }

    const mode = String(e.currentTarget.dataset.mode || "集团编码");
    if (mode === this.data.groupCodeMode) return;

    if (mode === "陌拜") {
      this.setData({
        groupCodeMode: mode,
        "formData.group_code": "陌拜",
        "formData.current_local_business": ["无"],
        localBusinessGroupName: "",
        localBusinessTotalAmount: "",
        localBusinessRows: [],
        localBusinessQueriedGroupCode: "",
        localBusinessQueryMatched: false,
        localBusinessQueryMessage: "该集团单位属于新集团客户，暂无业务信息",
      });
      return;
    }

    this.setData({
      groupCodeMode: mode,
      "formData.group_code": "",
      "formData.current_local_business": [],
      localBusinessGroupName: "",
      localBusinessTotalAmount: "",
      localBusinessRows: [],
      localBusinessQueriedGroupCode: "",
      localBusinessQueryMatched: false,
      localBusinessQueryMessage: "请输入集团编码后点击",
    });
  },

  async onGroupCodeConfirm() {
    if (
      (this.data.formLocked && !isClosedGroupCodeEditable(this.data)) ||
      this.data.localBusinessQueryLoading
    ) {
      return;
    }

    if (this.data.groupCodeMode === "陌拜") {
      this.setData({
        "formData.group_code": "陌拜",
        "formData.current_local_business": ["无"],
        localBusinessGroupName: "",
        localBusinessTotalAmount: "",
        localBusinessRows: [],
        localBusinessQueriedGroupCode: "",
        localBusinessQueryMatched: false,
        localBusinessQueryMessage: "该集团单位属于新集团客户，暂无业务信息",
      });
      return;
    }

    const groupCode = String(this.data.formData.group_code || "").trim();
    if (!groupCode) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "请先填写集团编码",
        theme: "warning",
      });
      return;
    }

    await this.queryLocalBusinessByGroupCode(groupCode, { showErrorToast: true });
  },

  async queryLocalBusinessByGroupCode(groupCode, options = {}) {
    const normalizedGroupCode = String(groupCode || "").trim();
    if (!normalizedGroupCode) return;
    const keepGroupName = shouldPreserveClosedGroupName(this.data);

    this.setData({
      localBusinessQueryLoading: true,
      localBusinessQueryMessage: "正在查询本网业务...",
    });

    try {
      const res = await request({
        url: "/jk_jkyw/",
        method: "GET",
        data: {
          group_code: normalizedGroupCode,
          all_data: true,
        },
      });

      const responseData = res?.data;
      const rows = Array.isArray(responseData?.rows)
        ? responseData.rows
        : Array.isArray(responseData?.items)
          ? responseData.items
          : Array.isArray(responseData?.data)
            ? responseData.data
            : Array.isArray(responseData)
              ? responseData
              : responseData && typeof responseData === "object"
              ? [responseData]
              : [];
      const matchedRow =
        rows.find((item) => String(item?.group_code || "").trim() === normalizedGroupCode) ||
        (rows.length === 1 ? rows[0] : null);

      if (!matchedRow) {
        this.setData({
          "formData.current_local_business": [],
          localBusinessGroupName: "",
          localBusinessTotalAmount: "",
          localBusinessRows: [],
          localBusinessQueryLoading: false,
          localBusinessQueriedGroupCode: normalizedGroupCode,
          localBusinessQueryMatched: false,
          localBusinessQueryMessage: "未查询到该集团编码对应的本网业务",
        });
        return;
      }

      const localBusinessRows = buildLocalBusinessRows(matchedRow);
      const localBusinessGroupName = getLocalBusinessGroupName(matchedRow);
      setCachedGroupName(normalizedGroupCode, localBusinessGroupName);
      const hasBusiness = localBusinessRows.length > 0;
      const localBusinessTotalAmount = hasBusiness ? formatLocalBusinessTotal(localBusinessRows) : "";
      this.setData({
        ...(!keepGroupName ? { "formData.group_name": localBusinessGroupName } : {}),
        "formData.current_local_business": hasBusiness
          ? localBusinessRows.map((item) => item.value)
          : ["无"],
        localBusinessGroupName,
        localBusinessTotalAmount,
        localBusinessRows: hasBusiness
          ? localBusinessRows
          : [{ label: "无", value: "无", amount: "" }],
        localBusinessQueryLoading: false,
        localBusinessQueriedGroupCode: normalizedGroupCode,
        localBusinessQueryMatched: true,
        localBusinessQueryMessage: hasBusiness ? "" : "该集团暂无本网业务使用情况",
      });
    } catch (error) {
      console.error("查询本网业务失败", error);
      this.setData({
        "formData.current_local_business": [],
        localBusinessGroupName: "",
        localBusinessTotalAmount: "",
        localBusinessRows: [],
        localBusinessQueryLoading: false,
        localBusinessQueriedGroupCode: normalizedGroupCode,
        localBusinessQueryMatched: false,
        localBusinessQueryMessage: "查询失败，请稍后重试",
      });
      if (options.showErrorToast) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "本网业务查询失败",
          theme: "error",
        });
      }
    }
  },

  async handleClosedGroupCodeUpdate() {
    if (
      this.data.savingClosedGroupCode ||
      this.data.submitting ||
      this.data.localBusinessQueryLoading
    ) {
      return;
    }
    if (!this.data.editingOpportunityClosed) return;

    const editingId = String(this.data.editingOpportunityId || "").trim();
    if (!editingId) return;

    const { formData } = this.data;
    const groupFieldPayload = buildClosedGroupCodeUpdatePayload(
      formData,
      this.data.groupCodeMode,
    );

    if (this.data.groupCodeMode === "陌拜") {
      if (!String(groupFieldPayload.group_name || "").trim()) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "请填写集团名称",
          theme: "warning",
        });
        return;
      }
    } else if (!isIntegerNumberText(groupFieldPayload.group_code)) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "集团编码必须为数字",
        theme: "warning",
      });
      return;
    }

    this.setData({ savingClosedGroupCode: true });

    try {
      const res = await request({
        url: `/jk_sjxs/${encodeURIComponent(editingId)}`,
        method: "PUT",
        data: groupFieldPayload,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        const responseData = res.data && typeof res.data === "object" ? res.data : {};
        const nextGroupCode = pickFirstFilled(
          responseData.group_code,
          groupFieldPayload.group_code,
        );
        const nextGroupName =
          this.data.groupCodeMode === "陌拜"
            ? pickFirstFilled(responseData.group_name, groupFieldPayload.group_name)
            : String(formData.group_name || "").trim();

        if (nextGroupCode && nextGroupCode !== "陌拜" && nextGroupName) {
          setCachedGroupName(nextGroupCode, nextGroupName);
        }
        setCachedOpportunityGroupPatch(editingId, {
          group_code: nextGroupCode,
          group_name: nextGroupName,
        });

        this.setData({
          "formData.group_code": nextGroupCode,
          "formData.group_name": nextGroupName,
          localBusinessGroupName:
            nextGroupCode === "陌拜" ? "" : this.data.localBusinessGroupName,
          closedGroupCodeEditable: true,
          formLocked: true,
        });
        Toast({
          context: this,
          selector: "#t-toast",
          message: "集团编码已修改",
          theme: "success",
        });
        return;
      }

      Toast({
        context: this,
        selector: "#t-toast",
        message: extractApiErrorMessage(res?.data),
        theme: "error",
      });
    } catch (error) {
      console.error("SJXS closed group code update exception:", error);
      Toast({
        context: this,
        selector: "#t-toast",
        message: extractApiErrorMessage(error?.data || error?.message || error),
        theme: "error",
      });
    } finally {
      this.setData({ savingClosedGroupCode: false });
    }
  },

  // 处理 Checkbox 变更
  onCheckboxChange(e) {
    if (this.data.formLocked) return;

    const { key } = e.currentTarget.dataset;
    const { value } = e.detail;
    let nextValue = normalizeOptionValues(value);
    if (key === "alien_operator") {
      const hasThirdParty = nextValue.indexOf(THIRD_PARTY_OPERATOR_VALUE) !== -1;
      const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
      const detailByOperator = normalizeAlienBusinessDetailByOperator(
        this.data.alienBusinessDetailByOperator,
      );
      const nextByOperator = {};
      const nextDetailByOperator = {};

      nextValue.forEach((operator) => {
        nextByOperator[operator] = normalizeOptionValues(byOperator[operator]);
        nextDetailByOperator[operator] = normalizeAlienBusinessDetailByOperator({
          [operator]: detailByOperator[operator] || {},
        })[operator] || {};
      });

      let nextActiveOperator = this.data.activeAlienOperator || "";
      if (!nextValue.length) {
        nextActiveOperator = "";
      } else if (!nextActiveOperator || nextValue.indexOf(nextActiveOperator) === -1) {
        nextActiveOperator = nextValue[0];
      }

      this.setData({
        alienBusinessByOperator: nextByOperator,
        alienBusinessDetailByOperator: nextDetailByOperator,
        selectedAlienOperatorOptions: getSelectedAlienOperatorOptions(
          nextValue,
          this.data.formData.third_party_operator_name,
        ),
        hasThirdPartyOperator: hasThirdParty,
        alienBusinessSummaries: buildAlienBusinessSummaries(
          nextValue,
          nextByOperator,
          this.data.formData.third_party_operator_name,
        ),
        activeAlienOperator: nextActiveOperator,
        "formData.alien_operator": nextValue,
        "formData.third_party_operator_name": hasThirdParty
          ? this.data.formData.third_party_operator_name
          : "",
        "formData.current_alien_business": nextActiveOperator
          ? normalizeOptionValues(nextByOperator[nextActiveOperator])
          : [],
        activeAlienBusinessRows: buildAlienBusinessDetailRows(
          nextActiveOperator,
          nextByOperator,
          nextDetailByOperator,
        ),
      });
      return;
    }
    if (key === "current_alien_business") {
      const activeOperator = this.data.activeAlienOperator || "";
      if (activeOperator) {
        const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
        const detailByOperator = normalizeAlienBusinessDetailByOperator(
          this.data.alienBusinessDetailByOperator,
        );
        byOperator[activeOperator] = nextValue;
        const nextBusinessDetailMap = {};
        nextValue.forEach((business) => {
          nextBusinessDetailMap[business] = createAlienBusinessDetail(
            detailByOperator?.[activeOperator]?.[business] || {
              contract_expire: this.data.defaultAlienContractExpire,
            },
          );
        });
        detailByOperator[activeOperator] = nextBusinessDetailMap;
        this.setData({
          alienBusinessByOperator: byOperator,
          alienBusinessDetailByOperator: detailByOperator,
          alienBusinessSummaries: buildAlienBusinessSummaries(
            this.data.formData.alien_operator,
            byOperator,
            this.data.formData.third_party_operator_name,
          ),
          [`formData.${key}`]: nextValue,
          activeAlienBusinessRows: buildAlienBusinessDetailRows(
            activeOperator,
            byOperator,
            detailByOperator,
          ),
        });
        return;
      }
    }
    this.setData({
      [`formData.${key}`]: nextValue
    });
  },

  async handleSaveOpportunityUpdate() {
    if (this.data.savingDraft || this.data.submitting) return;
    if (this.data.editingOpportunityClosed) return;

    const editingId = String(this.data.editingOpportunityId || "").trim();
    if (!editingId) return;

    const { formData } = this.data;
    const groupFieldPayload = buildResolvedGroupFieldPayload(
      formData,
      this.data.groupCodeMode,
      this.data.localBusinessGroupName,
    );
    const activeOperator = this.data.activeAlienOperator;
    const currentAlienBusiness = this.data.formData.current_alien_business || [];
    const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
    const detailByOperator = normalizeAlienBusinessDetailByOperator(
      this.data.alienBusinessDetailByOperator,
    );
    const legacyExpireByOperator = this.data.alienContractExpireByOperator || {};
    const legacyHandlePathByOperator = this.data.alienHandlePathByOperator || {};
    const legacyBusinessPriceByOperator = this.data.alienBusinessPriceByOperator || {};

    if (activeOperator) {
      byOperator[activeOperator] = normalizeOptionValues(currentAlienBusiness);
      if (!detailByOperator[activeOperator]) detailByOperator[activeOperator] = {};
    }

    const rawSelectedOperators = normalizeOptionValues(formData.alien_operator);
    const thirdPartyOperatorName = normalizeThirdPartyOperatorName(
      formData.third_party_operator_name,
    );
    const productEntries = cloneProductEntries(formData.product_entries, false);
    const allAlienBusinessesSet = new Set();

    rawSelectedOperators.forEach((op) => {
      const businesses = normalizeOptionValues(byOperator[op]);
      byOperator[op] = businesses;
      if (!detailByOperator[op]) detailByOperator[op] = {};
      businesses.forEach((business) => {
        if (!detailByOperator[op][business]) {
          detailByOperator[op][business] = createAlienBusinessDetail({
            contract_expire: legacyExpireByOperator[op],
            handling_path: legacyHandlePathByOperator[op],
            business_price: legacyBusinessPriceByOperator[op],
          });
        }
        allAlienBusinessesSet.add(business);
      });
    });

    const validationResult = validateDraftOpportunityForm({
      formData,
      groupCodeMode: this.data.groupCodeMode,
      groupFieldPayload,
      rawSelectedOperators,
      thirdPartyOperatorName,
      productEntries,
    });
    if (!validationResult.valid) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: validationResult.message,
        theme: "warning",
      });
      return;
    }

    this.setData({ savingDraft: true });

    try {
      const joinIfArray = (val) => (Array.isArray(val) ? val.join(";") : val);
      const productTypeNumber = serializeProductTypeNumber(productEntries);
      const reportLocationPayload = buildReportLocationPayload(formData);
      const nextFormData = {
        ...formData,
        current_alien_business: Array.from(allAlienBusinessesSet),
        product_entries: productEntries,
      };
      const updateData = {
        ...reportLocationPayload,
        group_type: formData.group_type,
        specific_industry: formData.specific_industry,
        specific_scene: formData.specific_scene,
        ...groupFieldPayload,
        belong_type: formData.ownership_type,
        group_member_count:
          formData.member_count === "" || formData.member_count === null || formData.member_count === undefined
            ? ""
            : Number(formData.member_count),
        current_business_requirements: formData.current_business_requirements,
        // 保存修改不提交 operators，避免触发后端 JkSjxsOperator 子表删除后复用的更新错误。
        customer_pain_points: joinIfArray(formData.pain_points),
        potential_opportunity: joinIfArray(formData.potential_opportunity),
        potential_opportunity_amount:
          formData.opportunity_amount === "" ||
          formData.opportunity_amount === null ||
          formData.opportunity_amount === undefined
            ? ""
            : Number(formData.opportunity_amount),
        contact_name: formData.key_person_name,
        contact_position: formData.key_person_position,
        contact_phone: formData.key_person_phone,
        product_type_number: productTypeNumber,
      };

      const res = await request({
        url: `/jk_sjxs/${encodeURIComponent(editingId)}`,
        method: "PUT",
        data: updateData,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        const responseData = res.data && typeof res.data === "object" ? res.data : {};
        const nextId = pickFirstFilled(responseData.id, editingId);
        const nextWorkOrderNo = pickFirstFilled(
          responseData.work_order_no,
          responseData.work_order_number,
          this.data.editingOpportunityWorkOrderNo,
        );
        removeLocalDraftOpportunity(this.data.editingDraftId);
        this.setData({
          editingOpportunityId: String(nextId),
          editingOpportunityWorkOrderNo: nextWorkOrderNo,
          editingDraftId: "",
          formData: nextFormData,
          alienBusinessByOperator: byOperator,
          alienBusinessDetailByOperator: detailByOperator,
        });
        Toast({
          context: this,
          selector: "#t-toast",
          message: "修改已保存",
          theme: "success",
        });
        return;
      }

      Toast({
        context: this,
        selector: "#t-toast",
        message: extractApiErrorMessage(res?.data),
        theme: "error",
      });
    } catch (e) {
      console.error("SJXS update save exception:", e);
      Toast({
        context: this,
        selector: "#t-toast",
        message: extractApiErrorMessage(e?.data || e?.message || e),
        theme: "error",
      });
    } finally {
      this.setData({ savingDraft: false });
    }
  },

  async handleSaveDraft() {
    if (this.data.editingOpportunityId) {
      await this.handleSaveOpportunityUpdate();
      return;
    }

    if (this.data.savingDraft || this.data.submitting) return;
    if (this.data.editingOpportunityClosed) return;

    const { formData } = this.data;
    const groupFieldPayload = buildResolvedGroupFieldPayload(
      formData,
      this.data.groupCodeMode,
      this.data.localBusinessGroupName,
    );
    const activeOperator = this.data.activeAlienOperator;
    const currentAlienBusiness = this.data.formData.current_alien_business || [];
    const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
    const detailByOperator = normalizeAlienBusinessDetailByOperator(
      this.data.alienBusinessDetailByOperator,
    );
    const legacyExpireByOperator = this.data.alienContractExpireByOperator || {};
    const legacyHandlePathByOperator = this.data.alienHandlePathByOperator || {};
    const legacyBusinessPriceByOperator = this.data.alienBusinessPriceByOperator || {};

    if (activeOperator) {
      byOperator[activeOperator] = normalizeOptionValues(currentAlienBusiness);
      if (!detailByOperator[activeOperator]) detailByOperator[activeOperator] = {};
    }

    const rawSelectedOperators = normalizeOptionValues(formData.alien_operator);
    const thirdPartyOperatorName = normalizeThirdPartyOperatorName(
      formData.third_party_operator_name,
    );
    const productEntries = cloneProductEntries(formData.product_entries, false);
    const allAlienBusinessesSet = new Set();

    rawSelectedOperators.forEach((op) => {
      const businesses = normalizeOptionValues(byOperator[op]);
      byOperator[op] = businesses;
      if (!detailByOperator[op]) detailByOperator[op] = {};
      businesses.forEach((business) => {
        if (!detailByOperator[op][business]) {
          detailByOperator[op][business] = createAlienBusinessDetail({
            contract_expire: legacyExpireByOperator[op],
            handling_path: legacyHandlePathByOperator[op],
            business_price: legacyBusinessPriceByOperator[op],
          });
        }
        allAlienBusinessesSet.add(business);
      });
    });

    const draftValidationResult = validateDraftOpportunityForm({
      formData,
      groupCodeMode: this.data.groupCodeMode,
      groupFieldPayload,
      rawSelectedOperators,
      thirdPartyOperatorName,
      productEntries,
    });
    if (!draftValidationResult.valid) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: draftValidationResult.message,
        theme: "warning",
      });
      return;
    }

    this.setData({ savingDraft: true });

    try {
      const nowText = normalizeDateTimeText(new Date().toISOString());
      const draftId = this.data.editingDraftId || `draft-${Date.now()}`;
      const nextFormData = {
        ...formData,
        current_alien_business: Array.from(allAlienBusinessesSet),
        product_entries: productEntries,
      };
      const title =
        [nextFormData.specific_scene, normalizeOptionValues(nextFormData.potential_opportunity).join(" / ")]
          .filter(Boolean)
          .join(" · ") ||
        nextFormData.group_code ||
        "草稿商机";
      const nextDraft = {
        id: draftId,
        sourceOpportunityId: this.data.editingOpportunityId || "",
        title,
        formData: nextFormData,
        activeAlienOperator: activeOperator,
        alienBusinessByOperator: byOperator,
        alienBusinessDetailByOperator: detailByOperator,
        createdAt: findLocalDraftOpportunity(draftId)?.createdAt || nowText,
        updatedAt: nowText,
      };
      const drafts = readLocalDraftOpportunityItems().filter((item) => item?.id !== draftId);
      writeLocalDraftOpportunityItems([nextDraft, ...drafts]);

      this.setData({
        editingDraftId: draftId,
        editingOpportunityTitle: title,
        editingOpportunityClosed: false,
        editingOpportunityFlowStatus: "draft",
        ...buildSubmitButtonState(false),
        formData: nextFormData,
        alienBusinessByOperator: byOperator,
        alienBusinessDetailByOperator: detailByOperator,
      });
      Toast({
        context: this,
        selector: "#t-toast",
        message: "草稿已保存到本地",
        theme: "success",
      });
    } catch (e) {
      console.error("SJXS draft save exception:", e);
      Toast({
        context: this,
        selector: "#t-toast",
        message: extractApiErrorMessage(e?.data || e) || "保存失败，请稍后重试",
        theme: "error",
      });
    } finally {
      this.setData({ savingDraft: false });
    }
  },

  // 提交表单
  async handleSubmit() {
    if (this.data.submitting) return;
    if (this.data.editingOpportunityClosed) return;

    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录可使用该功能，是否登录？",
      });
      return;
    }

    // 在提交前，同步当前正在编辑的异网运营商数据
    const { formData } = this.data;
    const groupFieldPayload = buildResolvedGroupFieldPayload(
      formData,
      this.data.groupCodeMode,
      this.data.localBusinessGroupName,
    );
    const groupCodeQueryMessage = getGroupCodeQuerySubmitMessage({
      groupCodeMode: this.data.groupCodeMode,
      formData,
      editingOpportunityId: this.data.editingOpportunityId,
      localBusinessQueryLoading: this.data.localBusinessQueryLoading,
      localBusinessQueryMatched: this.data.localBusinessQueryMatched,
      localBusinessQueriedGroupCode: this.data.localBusinessQueriedGroupCode,
      localBusinessQueryMessage: this.data.localBusinessQueryMessage,
    });
    if (groupCodeQueryMessage) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: groupCodeQueryMessage,
        theme: "warning",
      });
      return;
    }
    const activeOperator = this.data.activeAlienOperator;
    const currentAlienBusiness = this.data.formData.current_alien_business || [];
    const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
    const detailByOperator = normalizeAlienBusinessDetailByOperator(
      this.data.alienBusinessDetailByOperator,
    );
    const legacyExpireByOperator = this.data.alienContractExpireByOperator || {};
    const legacyHandlePathByOperator = this.data.alienHandlePathByOperator || {};
    const legacyBusinessPriceByOperator = this.data.alienBusinessPriceByOperator || {};
    
    if (activeOperator) {
      byOperator[activeOperator] = normalizeOptionValues(currentAlienBusiness);
      if (!detailByOperator[activeOperator]) detailByOperator[activeOperator] = {};
    }

    const rawSelectedOperators = normalizeOptionValues(formData.alien_operator);
    const thirdPartyOperatorName = normalizeThirdPartyOperatorName(
      formData.third_party_operator_name,
    );
    const productEntries = cloneProductEntries(formData.product_entries, false);
    const allAlienBusinessesSet = new Set();
    const toNumberOrEmpty = (val) => {
      if (val === "" || val === null || val === undefined) return "";
      const num = Number(val);
      return Number.isFinite(num) ? num : "";
    };

    rawSelectedOperators.forEach((op) => {
      const businesses = normalizeOptionValues(byOperator[op]);
      byOperator[op] = businesses;
      if (!detailByOperator[op]) detailByOperator[op] = {};
      businesses.forEach((business) => {
        if (!detailByOperator[op][business]) {
          detailByOperator[op][business] = createAlienBusinessDetail({
            contract_expire: legacyExpireByOperator[op],
            handling_path: legacyHandlePathByOperator[op],
            business_price: legacyBusinessPriceByOperator[op],
          });
        }
      });
      if (businesses.length > 0) {
        businesses.forEach((business) => allAlienBusinessesSet.add(business));
      }
    });
    
    formData.alien_operator = rawSelectedOperators;
    formData.current_alien_business = Array.from(allAlienBusinessesSet);
    formData.product_entries = productEntries;

    const submitValidationResult = validateSubmitOpportunityForm({
      formData,
      groupCodeMode: this.data.groupCodeMode,
      rawSelectedOperators,
      thirdPartyOperatorName,
      productEntries,
      byOperator,
      detailByOperator,
      editingOpportunityId: this.data.editingOpportunityId,
    });
    if (!submitValidationResult.valid) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: submitValidationResult.message,
        theme: "warning",
      });
      return;
    }

    this.setData({ submitting: true });

    try {
      const confirmContent = this.data.editingOpportunityId
        ? "请确认产品是否正确，提交后将进入工单闭环状态，请确认是否提交。"
        : "提交后将审核内容真实性，审核通过后，工单进入待蓄水状态，请确认是否提交。";
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: "提交确认",
          content: confirmContent,
          confirmColor: "#198aff",
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });

      if (!confirmed) return;

      const joinIfArray = (val) => (Array.isArray(val) ? val.join(";") : val);
      const productTypeNumber = serializeProductTypeNumber(productEntries);
      const reportLocationPayload = buildReportLocationPayload(formData);
      const editingId = String(this.data.editingOpportunityId || "").trim();
      const shouldCloseLoop = Boolean(editingId);

      const submitData = {
        ...reportLocationPayload,
        group_type: formData.group_type,
        specific_industry: formData.specific_industry,
        specific_scene: formData.specific_scene,
        ...groupFieldPayload,
        belong_type: formData.ownership_type,
        group_member_count: toNumberOrEmpty(formData.member_count),
        current_business_requirements: formData.current_business_requirements,
        customer_pain_points: joinIfArray(formData.pain_points),
        potential_opportunity: joinIfArray(formData.potential_opportunity),
        potential_opportunity_amount: toNumberOrEmpty(formData.opportunity_amount),
        contact_name: formData.key_person_name,
        contact_position: formData.key_person_position,
        contact_phone: formData.key_person_phone,
        product_type_number: productTypeNumber,
        is_closed_loop: shouldCloseLoop,
      };
      if (!editingId) {
        submitData.operators = buildSjxsOperatorsPayload({
          selectedOperators: rawSelectedOperators,
          thirdPartyOperatorName,
          businessByOperator: byOperator,
          detailByOperator,
        });
      }

      const res = await request({
        url: editingId ? `/jk_sjxs/${encodeURIComponent(editingId)}` : "/jk_sjxs/",
        method: editingId ? "PUT" : "POST",
        data: submitData,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        const responseData = res.data && typeof res.data === "object" ? res.data : {};
        const nextId = pickFirstFilled(responseData.id, editingId);
        const nextWorkOrderNo = pickFirstFilled(
          responseData.work_order_no,
          responseData.work_order_number,
          this.data.editingOpportunityWorkOrderNo,
        );
        const nextFlowInstanceId = pickFirstFilled(
          responseData.flow_instance_id,
          responseData.workflow_instance_id,
          this.data.editingOpportunityFlowInstanceId,
        );
        const nextFlowStatus = shouldCloseLoop ? "approved" : "pending";
        removeLocalDraftOpportunity(this.data.editingDraftId);
        this.pendingOpportunityId = "";
        this.hasHydratedPendingOpportunity = false;
        this.setData({
          editingOpportunityId: String(nextId || ""),
          editingOpportunityWorkOrderNo: nextWorkOrderNo,
          editingDraftId: "",
          editingOpportunityClosed: shouldCloseLoop,
          editingOpportunityFlowStatus: nextFlowStatus,
          editingOpportunityFlowInstanceId: String(nextFlowInstanceId || ""),
          showWorkflowEntry: shouldShowWorkflowEntry({
            flowInstanceId: nextFlowInstanceId,
            flowStatus: nextFlowStatus,
          }),
          workflowStatusText: getWorkflowStatusText(nextFlowStatus),
          workflowDetailStatus: nextFlowStatus,
          workflowDetailStatusText: getWorkflowStatusText(nextFlowStatus),
          formLocked: shouldCloseLoop,
          closedGroupCodeEditable: shouldCloseLoop,
          ...buildSubmitButtonState(shouldCloseLoop),
        });
        Toast({
          context: this,
          selector: "#t-toast",
          message: getSubmitSuccessMessage(res.data),
          theme: "success",
        });

        setTimeout(() => {
          const pages = getCurrentPages();
          if (pages.length > 1) {
            wx.navigateBack({
              delta: 1,
              fail: () => {
                wx.redirectTo({ url: LIST_PAGE_URL });
              },
            });
            return;
          }
          wx.redirectTo({ url: LIST_PAGE_URL });
        }, 200);
        return;
      }

      const errorData = res?.data || {};
      const errorMsg = extractApiErrorMessage(errorData);
      console.error("SJXS submit failed:", {
        statusCode: res?.statusCode,
        response: errorData,
        submitData,
      });
      console.error("[SJXS submit response JSON]", JSON.stringify(errorData, null, 2));
      console.error("[SJXS submitData JSON]", JSON.stringify(submitData, null, 2));
      Toast({
        context: this,
        selector: "#t-toast",
        message: String(errorMsg),
        theme: "error",
      });
    } catch (e) {
      console.error("SJXS submit exception:", e);
      const errorMsg = extractApiErrorMessage(e?.data || e?.message || e);
      Toast({
        context: this,
        selector: "#t-toast",
        message: String(errorMsg),
        theme: "error",
      });
    } finally {
      this.setData({ submitting: false });
    }
  }
});
