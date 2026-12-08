const auth = require("../../../../../utils/session/auth");
const { request } = require("../../../../../utils/network/request");
const themeBehavior = require("../../../../../utils/ui/themeBehavior");
const {
  buildSjxsOperatorsPayload,
  parseSjxsOperatorsResponse,
} = require("../sjxsOperators");
const { applyCachedOpportunityGroupPatch, getCachedGroupName } = require("../groupNameCache");
const { extractApiErrorMessage } = require("../opportunityError");
const { readLocalDraftOpportunityItems } = require("../opportunityDrafts");
const {
  normalizeOptionValues,
  pickFirstFilled,
  normalizeDigitsOnly,
  normalizeDecimalText,
  isIntegerNumberText,
  isDecimalNumberText,
  cloneAlienBusinessMap,
} = require("../opportunityFields");
const Toast = require("../toast");
const FORM_PAGE_URL = "/pages/app/jk/SJXS/SJTB/index";
const OPPORTUNITY_PAGE_SIZE = 12;

const toFlag = (value) => Number(value) === 1;
const WORK_ORDER_TITLE_PATTERN = /^jk_?sjgl_/i;

function getOpportunityClosedFlag(item) {
  if (!item || typeof item !== "object") return false;
  // 优先沿用后端正式契约 `is_closed_loop`，同时兼容历史字段，避免老数据展示异常。
  return (
    Boolean(item.is_closed_loop) ||
    toFlag(item.closed) ||
    toFlag(item.admin_confirmed) ||
    toFlag(item.is_closed) ||
    String(item.status || "").trim() === "closed"
  );
}

function getOpportunityFlowStatus(item) {
  return String(item?.flow_status || item?.workflow_status || "").trim();
}

function buildOpportunityStatusMeta({ isClosed, flowStatus }) {
  if (isClosed) {
    return { text: "已蓄水", className: "closed" };
  }
  if (flowStatus === "pending") {
    return { text: "待蓄水", className: "open" };
  }
  if (flowStatus === "rejected") {
    return { text: "已驳回", className: "rejected" };
  }
  if (flowStatus === "approved") {
    return { text: "已蓄水", className: "approved" };
  }
  return { text: "待蓄水", className: "open" };
}

function getOpportunityRecordPriority(record) {
  if (!record || typeof record !== "object") return 0;
  if (record.closed) return 3;
  if (String(record.flowStatus || "").trim() === "approved") return 2;
  if (String(record.flowStatus || "").trim() === "pending") return 1;
  return 0;
}

function compareOpportunityRecords(left, right) {
  const leftPriority = getOpportunityRecordPriority(left);
  const rightPriority = getOpportunityRecordPriority(right);
  if (leftPriority !== rightPriority) return rightPriority - leftPriority;

  const leftTime = pickFirstFilled(left?.updatedAt, left?.rawItem?.updated_at, left?.rawItem?.created_at);
  const rightTime = pickFirstFilled(right?.updatedAt, right?.rawItem?.updated_at, right?.rawItem?.created_at);
  if (leftTime < rightTime) return 1;
  if (leftTime > rightTime) return -1;
  return 0;
}

function dedupeOpportunityRecords(records) {
  const uniqueRecords = new Map();

  (Array.isArray(records) ? records : []).forEach((record) => {
    if (!record) return;
    const key = !record.isLocalDraft && record.workOrderNo
      ? `workOrder:${record.workOrderNo}`
      : `record:${String(record.id || record.rawId || "")}`;
    const existingRecord = uniqueRecords.get(key);
    if (!existingRecord || compareOpportunityRecords(existingRecord, record) > 0) {
      uniqueRecords.set(key, record);
    }
  });

  return Array.from(uniqueRecords.values()).sort(compareOpportunityRecords);
}

function getWorkOrderNo(item) {
  return pickFirstFilled(
    item?.work_order_no,
    item?.work_order_number,
    item?.order_no,
    item?.ticket_no,
    WORK_ORDER_TITLE_PATTERN.test(String(item?.title || "")) ? item.title : "",
    WORK_ORDER_TITLE_PATTERN.test(String(item?.opportunity_title || "")) ? item.opportunity_title : "",
    WORK_ORDER_TITLE_PATTERN.test(String(item?.summary_title || "")) ? item.summary_title : "",
  );
}

function getSelectedAlienOperatorOptions(selectedOperators) {
  const selectedSet = new Set(normalizeOptionValues(selectedOperators));
  return ALIEN_OPERATOR_OPTIONS.filter((item) => selectedSet.has(item.value));
}

function buildAlienBusinessSummaries(selectedOperators, byOperator) {
  return getSelectedAlienOperatorOptions(selectedOperators).map((item) => {
    const businesses = normalizeOptionValues(byOperator[item.value]);
    return {
      operator: item.value,
      label: item.label,
      businessesText: businesses.length ? businesses.join("、") : "未选择异网业务",
    };
  });
}

function getUserDisplayName(user) {
  if (!user || typeof user !== "object") return "";
  return String(
    user.real_name ||
      user.realName ||
      user.nick_name ||
      user.nickname ||
      user.user_name ||
      user.username ||
      user.phone ||
      user.phonenumber ||
      "",
  ).trim();
}

function getUserDepartmentName(user) {
  if (!user || typeof user !== "object") return "";
  return String(
    user.department ||
      user.dept_name ||
      user.deptName ||
      user.dept?.dept_name ||
      user.dept?.deptName ||
      "",
  ).trim();
}

function buildReporterProfileFromUserInfo(userInfo) {
  const deptName = getUserDepartmentName(userInfo);
  const deptFullName = String(userInfo?.dept_full_name || userInfo?.deptFullName || "").trim();
  let district = "";

  if (deptName.includes("船山") || deptFullName.includes("船山")) district = "船山分公司";
  else if (deptName.includes("安居") || deptFullName.includes("安居")) district = "安居分公司";
  else if (deptName.includes("大英") || deptFullName.includes("大英")) district = "大英分公司";
  else if (deptName.includes("射洪") || deptFullName.includes("射洪")) district = "射洪分公司";
  else if (deptName.includes("蓬溪") || deptFullName.includes("蓬溪")) district = "蓬溪分公司";
  else if (deptName.includes("市公司") || deptFullName.includes("市公司")) district = "市公司";

  const parts = deptFullName
    .split("/")
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    reporter_name: getUserDisplayName(userInfo),
    reporter_district: district,
    reporter_center: deptName || parts[parts.length - 1] || deptFullName,
  };
}

function splitMultiValueText(raw) {
  if (Array.isArray(raw)) return normalizeOptionValues(raw);
  if (raw === undefined || raw === null) return [];
  return Array.from(
    new Set(
      String(raw)
        .split(/[;；,，、\n]+/)
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  );
}

function normalizeDateTimeText(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}$/.test(text)) return `${text}-01`;
  return text.replace("T", " ").replace(/\.\d+$/, "").slice(0, 16);
}

function parseProductTypeNumber(raw) {
  if (Array.isArray(raw)) {
    return cloneProductEntries(raw, false);
  }

  const text = String(raw || "").trim();
  if (!text) return [];

  const colonSegments = text
    .split(/[：:]/)
    .map((item) => String(item || "").trim())
    .filter(Boolean);

  if (
    colonSegments.length >= 2 &&
    colonSegments.length % 2 === 0 &&
    colonSegments.every((item) => !/[\-|/|｜]/.test(item))
  ) {
    const nextEntries = [];
    for (let index = 0; index < colonSegments.length; index += 2) {
      nextEntries.push(createProductEntry(colonSegments[index], colonSegments[index + 1]));
    }
    return nextEntries;
  }

  return text
    .split(/[：:]/)
    .map((segment) => String(segment || "").trim())
    .filter(Boolean)
    .map((segment) => {
      const match = segment.match(/^(.+?)[\-|/|｜]\s*(.+)$/);
      if (match) {
        return createProductEntry(match[1], match[2]);
      }
      return createProductEntry("", segment);
    })
    .filter((item) => item.product_type || item.product_code);
}

function serializeProductTypeNumber(entries) {
  return (Array.isArray(entries) ? entries : [])
    .map((item) => ({
      product_type: String(item?.product_type || "").trim(),
      product_code: String(item?.product_code || "").trim(),
    }))
    .filter((item) => item.product_type && item.product_code)
    .map((item) => `${item.product_type}-${item.product_code}`)
    .join(":");
}

function matchesCurrentUserOpportunity(item, profile = {}) {
  const exactTokens = [
    profile.user_id,
    profile.login_no,
    profile.user_name,
    profile.phone,
  ]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);
  const nameToken = String(profile.reporter_name || "").trim().toLowerCase();

  if (!exactTokens.length && !nameToken) return true;

  const exactFields = [
    item?.user_id,
    item?.owner_id,
    item?.creator_id,
    item?.created_by,
    item?.reporter_id,
    item?.login_no,
    item?.creator_login_no,
    item?.user_name,
    item?.creator_username,
    item?.phone,
    item?.reporter_phone,
  ]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);

  if (exactTokens.length && exactFields.some((field) => exactTokens.indexOf(field) !== -1)) {
    return true;
  }

  const nameFields = [
    item?.reporter_name,
    item?.creator_name,
    item?.created_by_name,
    item?.owner_name,
    item?.report_user_name,
    item?.real_name,
  ]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);

  if (nameToken && nameFields.some((field) => field === nameToken || field.includes(nameToken))) {
    return true;
  }

  if (exactFields.length || nameFields.length) return false;
  return true;
}

function buildOpportunityRecordFromApi(rawItem, reporterProfile = {}) {
  const item = applyCachedOpportunityGroupPatch(rawItem);
  if (!item || typeof item !== "object") return null;

  const rawId =
    item.id || item.row_id || item.pk || item.record_id || item.opportunity_id || item.sjxs_id;
  if (rawId === undefined || rawId === null || rawId === "") return null;

  const parsedOperators = parseSjxsOperatorsResponse(item.operators);
  const selectedOperators = parsedOperators.selectedOperators;
  const alienBusinessByOperator = parsedOperators.businessByOperator;
  const alienContractExpireByOperator = {};
  const alienHandlePathByOperator = {};
  const alienBusinessPriceByOperator = {};
  const alienBusinessDetailByOperator = parsedOperators.detailByOperator;
  const productEntries = parseProductTypeNumber(item.product_type_number);
  const creatorProfile = buildReporterProfileFromUserInfo(item.user_info);

  const formSnapshot = cloneFormData({
    reporter_name: pickFirstFilled(creatorProfile.reporter_name, reporterProfile.reporter_name),
    reporter_district: pickFirstFilled(creatorProfile.reporter_district, reporterProfile.reporter_district),
    reporter_center: pickFirstFilled(creatorProfile.reporter_center, reporterProfile.reporter_center),
    group_type: pickFirstFilled(item.group_type),
    specific_industry: pickFirstFilled(item.specific_industry),
    specific_scene: pickFirstFilled(item.specific_scene),
    group_code: pickFirstFilled(item.group_code),
    group_name: pickFirstFilled(item.group_name),
    ownership_type: pickFirstFilled(item.belong_type, item.ownership_type),
    member_count: pickFirstFilled(item.group_member_count),
    current_local_business: splitMultiValueText(item.current_own_business),
    alien_operator: selectedOperators,
    pain_points: splitMultiValueText(item.customer_pain_points),
    potential_opportunity: splitMultiValueText(item.potential_opportunity),
    opportunity_amount: pickFirstFilled(item.potential_opportunity_amount),
    key_person_name: pickFirstFilled(item.contact_name),
    key_person_position: pickFirstFilled(item.contact_position),
    key_person_phone: pickFirstFilled(item.contact_phone),
    product_entries: productEntries,
  });
  const groupNameText =
    formSnapshot.group_name || getCachedGroupName(formSnapshot.group_code) || "未填写集团名称";

  const potentialText = splitMultiValueText(item.potential_opportunity).join(" / ");
  const workOrderNo = getWorkOrderNo(item);
  const title =
    pickFirstFilled(item.title, item.opportunity_title, item.summary_title) ||
    [formSnapshot.specific_scene, potentialText].filter(Boolean).join(" · ") ||
    formSnapshot.group_code ||
    "商机记录";
  const alienBusinessSummaryText = buildAlienBusinessSummaries(
    selectedOperators,
    alienBusinessByOperator,
  )
    .map((row) => `${row.label}：${row.businessesText}`)
    .join("；");
  const summary =
    pickFirstFilled(item.summary, item.remark) ||
    [
      formSnapshot.current_local_business.length
        ? `本网：${formSnapshot.current_local_business.join("、")}`
        : "",
      alienBusinessSummaryText ? `异网：${alienBusinessSummaryText}` : "",
      formSnapshot.pain_points.length ? `痛点：${formSnapshot.pain_points.join("、")}` : "",
    ]
      .filter(Boolean)
      .join(" | ") ||
    "待完善商机信息";
  const isClosed = getOpportunityClosedFlag(item);
  const flowStatus = getOpportunityFlowStatus(item);
  const flowInstanceId = pickFirstFilled(item.flow_instance_id, item.workflow_instance_id);
  const statusMeta = buildOpportunityStatusMeta({ isClosed, flowStatus });

  return {
    id: String(rawId),
    rawId,
    rawItem: item,
    workOrderNo,
    title,
    closed: isClosed,
    flowStatus,
    flowInstanceId,
    statusText: statusMeta.text,
    statusClassName: statusMeta.className,
    canEdit: flowStatus !== "pending" && !isClosed,
    actionText: isClosed ? "已蓄水" : "点击查看详情",
    updatedAt: normalizeDateTimeText(
      pickFirstFilled(item.updated_at, item.created_at, item.record_date, item.report_date),
    ),
    reporterName: formSnapshot.reporter_name || reporterProfile.reporter_name || "当前用户",
    summary,
    groupNameText,
    groupTypeText: formSnapshot.group_type || "待补充",
    specificIndustryText: formSnapshot.specific_industry || "待补充",
    sceneText: formSnapshot.specific_scene || "待补充具体场景",
    groupCode: formSnapshot.group_code || "未填写集团编码",
    potentialText: potentialText || "待补充潜在商机",
    amountText: formSnapshot.opportunity_amount ? `${formSnapshot.opportunity_amount} 万元` : "待补充",
    amountValueText: formSnapshot.opportunity_amount || "",
    productCount: productEntries.length,
    formSnapshot,
    activeAlienOperator: selectedOperators[0] || "",
    alienBusinessByOperator,
    alienBusinessDetailByOperator,
    alienContractExpireByOperator,
    alienHandlePathByOperator,
    alienBusinessPriceByOperator,
  };
}

function buildOpportunityRecordFromDraft(draft, reporterProfile = {}) {
  if (!draft || typeof draft !== "object") return null;
  const formSnapshot = cloneFormData(draft.formData || {});
  const productEntries = cloneProductEntries(formSnapshot.product_entries, false);
  const potentialText = normalizeOptionValues(formSnapshot.potential_opportunity).join(" / ");
  const id = String(draft.id || "").trim();
  if (!id) return null;

  return {
    id,
    rawId: id,
    rawItem: draft,
    isLocalDraft: true,
    workOrderNo: draft.workOrderNo || "",
    title:
      draft.title ||
      [formSnapshot.specific_scene, potentialText].filter(Boolean).join(" · ") ||
      formSnapshot.group_code ||
      "草稿商机",
    closed: false,
    flowStatus: "draft",
    flowInstanceId: "",
    statusText: "草稿",
    statusClassName: "draft",
    canEdit: true,
    actionText: "继续编辑",
    updatedAt: normalizeDateTimeText(draft.updatedAt || draft.createdAt || ""),
    reporterName: formSnapshot.reporter_name || reporterProfile.reporter_name || "当前用户",
    summary: "本地草稿，尚未提交",
    groupNameText: formSnapshot.group_name || "未填写集团名称",
    groupTypeText: formSnapshot.group_type || "待补充",
    specificIndustryText: formSnapshot.specific_industry || "待补充",
    sceneText: formSnapshot.specific_scene || "待补充具体场景",
    groupCode: formSnapshot.group_code || "未填写集团编码",
    potentialText: potentialText || "待补充潜在商机",
    amountText: formSnapshot.opportunity_amount ? `${formSnapshot.opportunity_amount} 万元` : "待补充",
    amountValueText: formSnapshot.opportunity_amount || "",
    productCount: productEntries.length,
    formSnapshot,
    activeAlienOperator: draft.activeAlienOperator || "",
    alienBusinessByOperator: cloneAlienBusinessMap(draft.alienBusinessByOperator),
    alienBusinessDetailByOperator: draft.alienBusinessDetailByOperator || {},
    alienContractExpireByOperator: cloneStringMap(draft.alienContractExpireByOperator),
    alienHandlePathByOperator: cloneStringMap(draft.alienHandlePathByOperator),
    alienBusinessPriceByOperator: cloneStringMap(draft.alienBusinessPriceByOperator),
  };
}

let productEntrySeed = 0;

function createProductEntry(productType = "", productCode = "") {
  productEntrySeed += 1;
  return {
    id: `product-${Date.now()}-${productEntrySeed}`,
    product_type: String(productType || "").trim(),
    product_code: String(productCode || "").trim(),
  };
}

function cloneProductEntries(entries, includeEmpty = false) {
  const nextEntries = (Array.isArray(entries) ? entries : [])
    .map((item) =>
      createProductEntry(
        item?.product_type || item?.productType || "",
        item?.product_code || item?.product_no || item?.productNo || item?.product_number || "",
      ),
    )
    .filter((item) => includeEmpty || item.product_type || item.product_code);

  return nextEntries;
}

function createInitialFormData() {
  return {
    reporter_name: "",
    reporter_district: "",
    reporter_center: "",
    group_type: "",
    specific_industry: "",
    specific_scene: "",
    group_code: "",
    ownership_type: "",
    member_count: "",
    current_local_business: [],
    current_business_requirements: "",
    current_alien_business: [],
    alien_operator: [],
    alien_contract_expire: "",
    alien_handle_path: "",
    alien_business_price: "",
    pain_points: [],
    potential_opportunity: [],
    opportunity_amount: "",
    key_person_name: "",
    key_person_position: "",
    key_person_phone: "",
    product_entries: [],
  };
}

function cloneFormData(source) {
  const formSource = source || {};
  const nextFormData = {
    ...createInitialFormData(),
    ...formSource,
    current_local_business: normalizeOptionValues(formSource.current_local_business),
    current_alien_business: normalizeOptionValues(formSource.current_alien_business),
    alien_operator: normalizeOptionValues(formSource.alien_operator),
    pain_points: normalizeOptionValues(formSource.pain_points),
    potential_opportunity: normalizeOptionValues(formSource.potential_opportunity),
    product_entries: cloneProductEntries(formSource.product_entries, false),
  };

  return nextFormData;
}

function cloneStringMap(source) {
  const nextMap = {};
  Object.keys(source || {}).forEach((key) => {
    const value = source[key];
    nextMap[key] = value === undefined || value === null ? "" : String(value).trim();
  });
  return nextMap;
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
  { label: "专线/宽带类", value: "专线/宽带类", icon: "/static/fontawesome/solid/laptop.svg" },
  { label: "5G定制网", value: "5G定制网", icon: "/static/fontawesome/solid/bullhorn.svg" },
  { label: "物联网", value: "物联网", icon: "/static/fontawesome/solid/gear.svg" },
  { label: "IDC机房", value: "IDC机房", icon: "/static/fontawesome/solid/server.svg" },
  { label: "安全服务", value: "安全服务", icon: "/static/fontawesome/solid/shield-halved.svg" },
  { label: "短彩类", value: "短彩类", icon: "/static/fontawesome/solid/comment-dots.svg" },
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
    pagedOpportunityList: [],
    opportunityStats: {
      total: 0,
      closed: 0,
      open: 0,
    },
    opportunityPagination: {
      page: 1,
      pageSize: OPPORTUNITY_PAGE_SIZE,
      total: 0,
      totalPages: 1,
      hasPrev: false,
      hasNext: false,
    },
    opportunityLoading: false,
    listSearchKeyword: "",
    listFilter: "all",
    editingOpportunityId: "",
    editingOpportunityTitle: "",
    editingOpportunityWorkOrderNo: "",
    
    // 选项数据
    localBusinessOptions: LOCAL_BUSINESS_OPTIONS,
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

    activeAlienOperator: "",
    selectedAlienOperatorOptions: [],
    alienBusinessByOperator: {},
    alienContractExpireByOperator: {},
    alienHandlePathByOperator: {},
    alienBusinessPriceByOperator: {},
    alienBusinessSummaries: [],
    defaultAlienContractExpire: "",
    
    // Date Picker 状态
    datePickerVisible: false,
    
    submitting: false,
  },

  onLoad() {
    this.initUserInfo();
    this.loadLouyuData();
    
    // 获取当前年月
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    
    // 对复选框选项进行长度排序，较短的排前面，确保 3 列布局更美观
    const sortByLength = (a, b) => a.label.length - b.label.length;
    
    this.setData(
      {
        defaultAlienContractExpire: currentMonth,
        painPointsOptions: [...this.data.painPointsOptions].sort(sortByLength),
        potentialOpportunityOptions: [...this.data.potentialOpportunityOptions].sort(sortByLength),
        localBusinessOptions: [...this.data.localBusinessOptions].sort(sortByLength),
        alienBusinessOptions: [...this.data.alienBusinessOptions].sort(sortByLength),
        alienOperatorOptions: [...this.data.alienOperatorOptions].sort(sortByLength),
      },
      () => {
        this.resetFormForCreate(false);
      },
    );
  },

  onShow() {
    this.fetchOpportunityList();
  },

  async initUserInfo() {
    try {
      let userInfo = await auth.fetchMe();
      if (!userInfo) {
        userInfo = auth.getUserInfo();
      }

      if (userInfo) {
        // 获取姓名：优先使用 real_name，其次 nick_name
        const name = userInfo.real_name || userInfo.nick_name || userInfo.nickname || "未知用户";
        
        // 获取部门信息并解析市/区县和部门/服务中心
        // 假设字段名为 dept_name (例如: "船山分公司-政企中心")
        const deptName = userInfo.dept_name || userInfo.deptName || "";
        let district = "市公司";
        let center = "无";

        if (deptName && deptName !== "null" && deptName !== "无") {
          if (deptName.includes("船山")) district = "船山分公司";
          else if (deptName.includes("安居")) district = "安居分公司";
          else if (deptName.includes("大英")) district = "大英分公司";
          else if (deptName.includes("射洪")) district = "射洪分公司";
          else if (deptName.includes("蓬溪")) district = "蓬溪分公司";
          
          center = deptName; // 使用完整的部门名称作为 部门/服务中心
        }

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
    wx.navigateBack();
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

  syncOpportunityListPage(targetPage = 1) {
    const filteredList = Array.isArray(this.data.opportunityList) ? this.data.opportunityList : [];
    const pageSize = Number(this.data.opportunityPagination?.pageSize) || OPPORTUNITY_PAGE_SIZE;
    const total = filteredList.length;
    const totalPages = total ? Math.ceil(total / pageSize) : 1;
    const nextPage = total ? Math.min(Math.max(Number(targetPage) || 1, 1), totalPages) : 1;
    const startIndex = (nextPage - 1) * pageSize;

    this.setData({
      pagedOpportunityList: filteredList.slice(startIndex, startIndex + pageSize),
      opportunityPagination: {
        page: nextPage,
        pageSize,
        total,
        totalPages,
        hasPrev: total > 0 && nextPage > 1,
        hasNext: total > 0 && nextPage < totalPages,
      },
    });
  },

  applyOpportunityListFilters(resetPage = true) {
    const sourceList = Array.isArray(this.data.allOpportunityList)
      ? this.data.allOpportunityList
      : [];
    const keyword = String(this.data.listSearchKeyword || "").trim().toLowerCase();
    const filter = this.data.listFilter || "all";

    const filteredList = sourceList.filter((item) => {
      if (filter !== "all") {
        const statusClassName = item.statusClassName === "approved" ? "closed" : item.statusClassName;
        if (statusClassName !== filter) return false;
      }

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
    const currentPage = this.data.opportunityPagination?.page || 1;

    this.setData({
      opportunityList: filteredList,
      opportunityStats: {
        total: sourceList.length,
        closed: closedCount,
        open: sourceList.length - closedCount,
      },
    }, () => {
      this.syncOpportunityListPage(resetPage ? 1 : currentPage);
    });
  },

  async fetchOpportunityList() {
    if (this.data.opportunityLoading) return;
    if (!auth.isLoggedIn()) {
      const profile = {
        reporter_name: this.data.formData.reporter_name,
        reporter_district: this.data.formData.reporter_district,
        reporter_center: this.data.formData.reporter_center,
      };
      const draftRecords = readLocalDraftOpportunityItems()
        .map((item) => buildOpportunityRecordFromDraft(item, profile))
        .filter(Boolean);
      this.setData({
        allOpportunityList: draftRecords,
      }, () => {
        this.applyOpportunityListFilters(true);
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
        .concat(
          readLocalDraftOpportunityItems()
            .map((item) => buildOpportunityRecordFromDraft(item, profile))
            .filter(Boolean),
        );
      const dedupedRecords = dedupeOpportunityRecords(records);
      this.setData(
        {
          allOpportunityList: dedupedRecords,
        },
        () => {
          this.applyOpportunityListFilters(true);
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
        pagedOpportunityList: [],
        opportunityPagination: {
          page: 1,
          pageSize: OPPORTUNITY_PAGE_SIZE,
          total: 0,
          totalPages: 1,
          hasPrev: false,
          hasNext: false,
        },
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
    nextFormData.alien_contract_expire = this.data.defaultAlienContractExpire || "";

    const nextState = {
      formData: nextFormData,
      editingOpportunityId: "",
      editingOpportunityTitle: "",
      editingOpportunityWorkOrderNo: "",
      activeAlienOperator: "",
      selectedAlienOperatorOptions: [],
      alienBusinessByOperator: {},
      alienContractExpireByOperator: {},
      alienHandlePathByOperator: {},
      alienBusinessPriceByOperator: {},
      alienBusinessSummaries: [],
    };

    if (shouldSwitchView) {
      nextState.activeView = "form";
    }

    this.setData(nextState);
  },

  applyOpportunityRecord(record) {
    if (!record) return;

    const formData = cloneFormData(record.formSnapshot);
    const selectedOperators = normalizeOptionValues(formData.alien_operator);
    const alienBusinessByOperator = cloneAlienBusinessMap(record.alienBusinessByOperator);
    const alienContractExpireByOperator = cloneStringMap(record.alienContractExpireByOperator);
    const alienHandlePathByOperator = cloneStringMap(record.alienHandlePathByOperator);
    const alienBusinessPriceByOperator = cloneStringMap(record.alienBusinessPriceByOperator);

    selectedOperators.forEach((operator) => {
      if (!alienBusinessByOperator[operator]) alienBusinessByOperator[operator] = [];
      if (!alienContractExpireByOperator[operator]) {
        alienContractExpireByOperator[operator] = this.data.defaultAlienContractExpire;
      }
      if (!alienHandlePathByOperator[operator]) alienHandlePathByOperator[operator] = "";
      if (!alienBusinessPriceByOperator[operator]) alienBusinessPriceByOperator[operator] = "";
    });

    const activeAlienOperator =
      selectedOperators.indexOf(record.activeAlienOperator) !== -1
        ? record.activeAlienOperator
        : selectedOperators[0] || "";

    formData.current_alien_business = activeAlienOperator
      ? normalizeOptionValues(alienBusinessByOperator[activeAlienOperator])
      : [];
    formData.alien_contract_expire = activeAlienOperator
      ? alienContractExpireByOperator[activeAlienOperator] || this.data.defaultAlienContractExpire
      : this.data.defaultAlienContractExpire;
    formData.alien_handle_path = activeAlienOperator
      ? alienHandlePathByOperator[activeAlienOperator] || ""
      : "";
    formData.alien_business_price = activeAlienOperator
      ? alienBusinessPriceByOperator[activeAlienOperator] || ""
      : "";

    this.setData({
      activeView: "form",
      editingOpportunityId: record.id,
      editingOpportunityTitle: record.title,
      editingOpportunityWorkOrderNo: record.workOrderNo || "",
      formData,
      activeAlienOperator,
      selectedAlienOperatorOptions: getSelectedAlienOperatorOptions(selectedOperators),
      alienBusinessByOperator,
      alienContractExpireByOperator,
      alienHandlePathByOperator,
      alienBusinessPriceByOperator,
      alienBusinessSummaries: buildAlienBusinessSummaries(selectedOperators, alienBusinessByOperator),
    });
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
    wx.navigateTo({
      url: FORM_PAGE_URL,
    });
  },

  onListSearchInput(e) {
    this.setData(
      {
        listSearchKeyword: e?.detail?.value || "",
      },
      () => {
        this.applyOpportunityListFilters(true);
      },
    );
  },

  onListSearchClear() {
    this.setData(
      {
        listSearchKeyword: "",
      },
      () => {
        this.applyOpportunityListFilters(true);
      },
    );
  },

  onListSearchConfirm() {
    this.applyOpportunityListFilters(true);
  },

  onListFilterChange(e) {
    const filter = e.currentTarget.dataset.filter;
    if (this.data.listFilter === filter) return;
    this.setData({ listFilter: filter }, () => {
      this.applyOpportunityListFilters(true);
    });
  },

  onOpportunityPagePrev() {
    if (!this.data.opportunityPagination?.hasPrev) return;
    this.syncOpportunityListPage((this.data.opportunityPagination?.page || 1) - 1);
  },

  onOpportunityPageNext() {
    if (!this.data.opportunityPagination?.hasNext) return;
    this.syncOpportunityListPage((this.data.opportunityPagination?.page || 1) + 1);
  },

  onOpportunityCardTap(e) {
    const { id } = e.currentTarget.dataset;
    const record = (this.data.opportunityList || []).find((item) => item.id === id);
    if (!record) return;

    wx.navigateTo({
      url: record.isLocalDraft
        ? `${FORM_PAGE_URL}?draftId=${encodeURIComponent(record.id)}`
        : `${FORM_PAGE_URL}?id=${encodeURIComponent(record.id)}`,
    });
  },

  onAddProductEntry() {
    this.setData({
      "formData.product_entries": [
        ...(this.data.formData.product_entries || []),
        createProductEntry(),
      ],
    });
  },

  onRemoveProductEntry(e) {
    const { id } = e.currentTarget.dataset;
    this.setData({
      "formData.product_entries": (this.data.formData.product_entries || []).filter(
        (item) => item.id !== id,
      ),
    });
  },

  onProductFieldChange(e) {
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

  // 处理 Picker 点击
  onPickerClick(e) {
    const { key } = e.currentTarget.dataset;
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
    const { value, label } = e.detail;
    const key = this.data.pickerKey;
    const selectedValue = value[0];
    const selectedLabel = label[0];

    console.log(`Picker 选择变更 [${key}]:`, { selectedValue, selectedLabel });

    if (key === "alien_handle_path" && this.data.activeAlienOperator) {
      const nextHandlePathByOperator = {
        ...(this.data.alienHandlePathByOperator || {}),
        [this.data.activeAlienOperator]: selectedValue,
      };
      this.setData({
        alienHandlePathByOperator: nextHandlePathByOperator,
        [`formData.${key}`]: selectedValue,
        pickerVisible: false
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
    this.setData({ pickerVisible: false });
  },

  onAlienOperatorTabTap(e) {
    const nextOperator = e.currentTarget.dataset.value || "";
    if (!nextOperator) return;
    if ((this.data.formData.alien_operator || []).indexOf(nextOperator) === -1) return;

    const prevOperator = this.data.activeAlienOperator || "";
    const contractExpireByOperator = { ...(this.data.alienContractExpireByOperator || {}) };
    const handlePathByOperator = { ...(this.data.alienHandlePathByOperator || {}) };
    const businessPriceByOperator = { ...(this.data.alienBusinessPriceByOperator || {}) };
    const businessByOperator = { ...(this.data.alienBusinessByOperator || {}) };

    if (prevOperator) {
      businessByOperator[prevOperator] = normalizeOptionValues(
        this.data.formData.current_alien_business || [],
      );
      contractExpireByOperator[prevOperator] = String(
        this.data.formData.alien_contract_expire || "",
      ).trim();
      handlePathByOperator[prevOperator] = String(
        this.data.formData.alien_handle_path || "",
      ).trim();
      businessPriceByOperator[prevOperator] = String(
        this.data.formData.alien_business_price || "",
      ).trim();
    }

    const nextAlienBusiness = normalizeOptionValues(
      businessByOperator[nextOperator],
    );

    this.setData({
      activeAlienOperator: nextOperator,
      alienBusinessByOperator: businessByOperator,
      alienContractExpireByOperator: contractExpireByOperator,
      alienHandlePathByOperator: handlePathByOperator,
      alienBusinessPriceByOperator: businessPriceByOperator,
      "formData.current_alien_business": nextAlienBusiness,
      "formData.alien_contract_expire":
        contractExpireByOperator[nextOperator] || this.data.defaultAlienContractExpire,
      "formData.alien_handle_path": handlePathByOperator[nextOperator] || "",
      "formData.alien_business_price": businessPriceByOperator[nextOperator] || "",
    });
  },

  onColumnChange(e) {
    console.log("picker pick:", e.detail);
  },

  // 搜索相关方法
  onSearchChange(e) {
    const { value } = e.detail;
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
    this.setData({
      searchValue: "",
      searchOptions: this.data.originalOptions
    });
  },

  onSearchSelect(e) {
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
      searchVisible: false
    });
  },

  onSearchVisibleChange(e) {
    const visible = Boolean(e.detail?.visible);
    this.setData({ searchVisible: visible });
  },

  // 处理日期选择
  onDatePickerClick() {
    this.setData({ datePickerVisible: true });
  },

  onDatePickerChange(e) {
    const { value } = e.detail;
    if (this.data.activeAlienOperator) {
      const nextContractExpireByOperator = {
        ...(this.data.alienContractExpireByOperator || {}),
        [this.data.activeAlienOperator]: value,
      };
      this.setData({
        alienContractExpireByOperator: nextContractExpireByOperator,
        "formData.alien_contract_expire": value,
        datePickerVisible: false
      });
      return;
    }

    this.setData({
      "formData.alien_contract_expire": value,
      datePickerVisible: false
    });
  },

  onDatePickerCancel() {
    this.setData({ datePickerVisible: false });
  },

  // 处理输入框变更
  onInputChange(e) {
    const { key } = e.currentTarget.dataset;
    const { value } = e.detail;

    if (key === "group_code" || key === "member_count") {
      this.setData({ [`formData.${key}`]: normalizeDigitsOnly(value) });
      return;
    }

    if (key === "opportunity_amount") {
      this.setData({ [`formData.${key}`]: normalizeDecimalText(value) });
      return;
    }

    if (key === "alien_business_price" && this.data.activeAlienOperator) {
      const nextBusinessPriceByOperator = {
        ...(this.data.alienBusinessPriceByOperator || {}),
        [this.data.activeAlienOperator]: value,
      };
      this.setData({
        alienBusinessPriceByOperator: nextBusinessPriceByOperator,
        [`formData.${key}`]: value
      });
      return;
    }

    this.setData({
      [`formData.${key}`]: value
    });
  },

  // 处理 Checkbox 变更
  onCheckboxChange(e) {
    const { key } = e.currentTarget.dataset;
    const { value } = e.detail;
    let nextValue = normalizeOptionValues(value);
    if (key === "alien_operator") {
      const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
      const contractExpireByOperator = { ...(this.data.alienContractExpireByOperator || {}) };
      const handlePathByOperator = { ...(this.data.alienHandlePathByOperator || {}) };
      const businessPriceByOperator = { ...(this.data.alienBusinessPriceByOperator || {}) };
      const nextByOperator = {};
      const nextContractExpireByOperator = {};
      const nextHandlePathByOperator = {};
      const nextBusinessPriceByOperator = {};

      nextValue.forEach((operator) => {
        nextByOperator[operator] = normalizeOptionValues(byOperator[operator]);
        nextContractExpireByOperator[operator] =
          contractExpireByOperator[operator] || this.data.defaultAlienContractExpire;
        nextHandlePathByOperator[operator] = handlePathByOperator[operator] || "";
        nextBusinessPriceByOperator[operator] = businessPriceByOperator[operator] || "";
      });

      let nextActiveOperator = this.data.activeAlienOperator || "";
      if (!nextValue.length) {
        nextActiveOperator = "";
      } else if (!nextActiveOperator || nextValue.indexOf(nextActiveOperator) === -1) {
        nextActiveOperator = nextValue[0];
      }

      this.setData({
        alienBusinessByOperator: nextByOperator,
        alienContractExpireByOperator: nextContractExpireByOperator,
        alienHandlePathByOperator: nextHandlePathByOperator,
        alienBusinessPriceByOperator: nextBusinessPriceByOperator,
        selectedAlienOperatorOptions: getSelectedAlienOperatorOptions(nextValue),
        alienBusinessSummaries: buildAlienBusinessSummaries(nextValue, nextByOperator),
        activeAlienOperator: nextActiveOperator,
        "formData.alien_operator": nextValue,
        "formData.current_alien_business": nextActiveOperator
          ? normalizeOptionValues(nextByOperator[nextActiveOperator])
          : [],
        "formData.alien_contract_expire": nextActiveOperator
          ? nextContractExpireByOperator[nextActiveOperator]
          : this.data.defaultAlienContractExpire,
        "formData.alien_handle_path": nextActiveOperator
          ? nextHandlePathByOperator[nextActiveOperator]
          : "",
        "formData.alien_business_price": nextActiveOperator
          ? nextBusinessPriceByOperator[nextActiveOperator]
          : "",
      });
      return;
    }
    if (key === "current_alien_business") {
      const activeOperator = this.data.activeAlienOperator || "";
      if (activeOperator) {
        const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
        byOperator[activeOperator] = nextValue;
        this.setData({
          alienBusinessByOperator: byOperator,
          alienBusinessSummaries: buildAlienBusinessSummaries(
            this.data.formData.alien_operator,
            byOperator,
          ),
          [`formData.${key}`]: nextValue,
        });
        return;
      }
    }
    this.setData({
      [`formData.${key}`]: nextValue
    });
  },

  // 提交表单
  async handleSubmit() {
    if (this.data.submitting) return;

    if (!auth.isLoggedIn()) {
      await auth.showLoginModal({
        content: "登录可使用该功能，是否登录？",
      });
      return;
    }

    // 在提交前，同步当前正在编辑的异网运营商数据
    const { formData } = this.data;
    const activeOperator = this.data.activeAlienOperator;
    const currentAlienBusiness = this.data.formData.current_alien_business || [];
    const byOperator = { ...(this.data.alienBusinessByOperator || {}) };
    const contractExpireByOperator = { ...(this.data.alienContractExpireByOperator || {}) };
    const handlePathByOperator = { ...(this.data.alienHandlePathByOperator || {}) };
    const businessPriceByOperator = { ...(this.data.alienBusinessPriceByOperator || {}) };
    
    if (activeOperator) {
      byOperator[activeOperator] = normalizeOptionValues(currentAlienBusiness);
      contractExpireByOperator[activeOperator] = String(formData.alien_contract_expire || "").trim();
      handlePathByOperator[activeOperator] = String(formData.alien_handle_path || "").trim();
      businessPriceByOperator[activeOperator] = String(formData.alien_business_price || "").trim();
    }

    const rawSelectedOperators = normalizeOptionValues(formData.alien_operator);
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
      if (businesses.length > 0) {
        businesses.forEach((business) => allAlienBusinessesSet.add(business));
      }
    });
    
    formData.alien_operator = rawSelectedOperators;
    formData.current_alien_business = Array.from(allAlienBusinessesSet);
    formData.product_entries = productEntries;

    const incompleteProductEntry = productEntries.find(
      (item) => !item.product_type || !item.product_code,
    );
    if (incompleteProductEntry) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "请完整填写产品类型和产品号",
        theme: "warning",
      });
      return;
    }

    const requiredFields = [
      { key: "group_type", label: "集团类型" },
      { key: "specific_industry", label: "具体行业" },
      { key: "group_code", label: "集团编码" },
      { key: "ownership_type", label: "所属类型" },
      { key: "member_count", label: "集团成员数量" },
      { key: "alien_operator", label: "异网运营商" },
      { key: "alien_contract_expire", label: "异网业务合约到期时间" },
      { key: "alien_handle_path", label: "异网办理路径" },
      { key: "alien_business_price", label: "异网业务资费价格" },
      { key: "pain_points", label: "当前客户痛点" },
      { key: "potential_opportunity", label: "潜在商机" },
      { key: "opportunity_amount", label: "潜在商机金额" },
      { key: "key_person_name", label: "关键人姓名" },
      { key: "key_person_position", label: "关键人职位" },
      { key: "key_person_phone", label: "关键人联系电话" },
    ];

    if (formData.group_type === "商客") {
      requiredFields.push({ key: "specific_scene", label: "所属具体场景" });
    }

    const missingField = requiredFields.find((field) => {
      const val = formData[field.key];
      return !val || (Array.isArray(val) && val.length === 0);
    });
    if (missingField) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: `请填写${missingField.label}`,
        theme: "warning",
      });
      return;
    }

    if (!isIntegerNumberText(formData.group_code)) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "集团编码必须为数字",
        theme: "warning",
      });
      return;
    }

    if (!isIntegerNumberText(formData.member_count)) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "集团成员数量必须为数字",
        theme: "warning",
      });
      return;
    }

    if (!isDecimalNumberText(formData.opportunity_amount)) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: "潜在商机金额必须为数字",
        theme: "warning",
      });
      return;
    }

    const operatorWithoutBusiness = rawSelectedOperators.find(
      (operator) => normalizeOptionValues(byOperator[operator]).length === 0,
    );
    if (operatorWithoutBusiness) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: `请填写${operatorWithoutBusiness}对应的异网业务情况`,
        theme: "warning",
      });
      return;
    }

    const operatorWithoutExpire = rawSelectedOperators.find(
      (operator) => !String(contractExpireByOperator[operator] || "").trim(),
    );
    if (operatorWithoutExpire) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: `请填写${operatorWithoutExpire}的异网业务合约到期时间`,
        theme: "warning",
      });
      return;
    }

    const operatorWithoutHandlePath = rawSelectedOperators.find(
      (operator) => !String(handlePathByOperator[operator] || "").trim(),
    );
    if (operatorWithoutHandlePath) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: `请填写${operatorWithoutHandlePath}的异网办理路径`,
        theme: "warning",
      });
      return;
    }

    const operatorWithoutBusinessPrice = rawSelectedOperators.find(
      (operator) => !String(businessPriceByOperator[operator] || "").trim(),
    );
    if (operatorWithoutBusinessPrice) {
      Toast({
        context: this,
        selector: "#t-toast",
        message: `请填写${operatorWithoutBusinessPrice}的异网资费价格`,
        theme: "warning",
      });
      return;
    }

    this.setData({ submitting: true });

    try {
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: "提交确认",
          content: "提交后将审核内容真实性，审核通过后，工单进入待蓄水状态，请确认是否提交。",
          confirmColor: "#198aff",
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });

      if (!confirmed) return;

      const joinIfArray = (val) => (Array.isArray(val) ? val.join(";") : val);
      const productTypeNumber = serializeProductTypeNumber(productEntries);
      const detailByOperator = {};
      rawSelectedOperators.forEach((operator) => {
        const businesses = normalizeOptionValues(byOperator[operator]);
        detailByOperator[operator] = {};
        businesses.forEach((business) => {
          detailByOperator[operator][business] = {
            handling_path: handlePathByOperator[operator] || "",
            business_price: businessPriceByOperator[operator] || "",
            contract_expire: contractExpireByOperator[operator] || "",
          };
        });
      });

      const submitData = {
        group_type: formData.group_type,
        specific_industry: formData.specific_industry,
        specific_scene: formData.specific_scene,
        group_code: formData.group_code,
        belong_type: formData.ownership_type,
        group_member_count: toNumberOrEmpty(formData.member_count),
        current_business_requirements: formData.current_business_requirements || "",
        operators: buildSjxsOperatorsPayload({
          selectedOperators: rawSelectedOperators,
          businessByOperator: byOperator,
          detailByOperator,
        }),
        customer_pain_points: joinIfArray(formData.pain_points),
        potential_opportunity: joinIfArray(formData.potential_opportunity),
        potential_opportunity_amount: toNumberOrEmpty(formData.opportunity_amount),
        contact_name: formData.key_person_name,
        contact_position: formData.key_person_position,
        contact_phone: formData.key_person_phone,
        product_type_number: productTypeNumber,
        is_closed_loop: true,
      };

      const res = await request({
        url: this.data.editingOpportunityId
          ? `/jk_sjxs/${encodeURIComponent(this.data.editingOpportunityId)}`
          : "/jk_sjxs/",
        method: this.data.editingOpportunityId ? "PUT" : "POST",
        data: submitData,
      });

      if (res.statusCode === 200 || res.statusCode === 201) {
        Toast({
          context: this,
          selector: "#t-toast",
          message: "提交成功，商机已蓄水",
          theme: "success",
        });

        this.resetFormForCreate(false);
        this.setData({
          activeView: "list",
          listSearchKeyword: "",
        });
        await this.fetchOpportunityList();
        return;
      }

      const errorData = res?.data || {};
      const errorMsg = extractApiErrorMessage(errorData);
      console.error("SJXS submit failed:", {
        statusCode: res?.statusCode,
        response: errorData,
        submitData,
      });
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
