const { parseSjxsOperatorsResponse } = require("../../sjxsOperators");
const { applyCachedOpportunityGroupPatch, getCachedGroupName } = require("../../groupNameCache");
const { normalizeOptionValues, pickFirstFilled } = require("../../opportunityFields");
const {
  cloneFormData,
  cloneProductEntries,
  createProductEntry,
  normalizeReportLocation,
} = require("./form");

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

function buildReporterProfileFromUser(user) {
  const deptName = getUserDepartmentName(user);
  let district = "";

  if (deptName.includes("船山")) district = "船山分公司";
  else if (deptName.includes("安居")) district = "安居分公司";
  else if (deptName.includes("大英")) district = "大英分公司";
  else if (deptName.includes("射洪")) district = "射洪分公司";
  else if (deptName.includes("蓬溪")) district = "蓬溪分公司";
  else if (deptName.includes("市公司")) district = "市公司";

  return {
    reporter_name: getUserDisplayName(user),
    reporter_district: district,
    reporter_center: deptName,
  };
}

function buildReporterProfileFromUserInfo(userInfo) {
  const profile = buildReporterProfileFromUser(userInfo);
  const deptFullName = String(userInfo?.dept_full_name || userInfo?.deptFullName || "").trim();
  if (!profile.reporter_district && deptFullName.includes("市公司")) {
    profile.reporter_district = "市公司";
  }
  if (!profile.reporter_center && deptFullName) {
    const parts = deptFullName
      .split("/")
      .map((item) => item.trim())
      .filter(Boolean);
    profile.reporter_center = parts[parts.length - 1] || deptFullName;
  }
  return profile;
}

function normalizeThirdPartyOperatorName(value) {
  return String(value || "").trim();
}

function getSelectedAlienOperatorOptions(selectedOperators, thirdPartyOperatorName = "") {
  return normalizeOptionValues(selectedOperators).map((value) => {
    if (value !== "三方运营商") {
      return { value, label: value };
    }
    const nextLabel = normalizeThirdPartyOperatorName(thirdPartyOperatorName) || value;
    return {
      value,
      label: nextLabel,
      submitValue: normalizeThirdPartyOperatorName(thirdPartyOperatorName) || value,
    };
  });
}

function buildAlienBusinessSummaries(selectedOperators, byOperator, thirdPartyOperatorName = "") {
  return getSelectedAlienOperatorOptions(selectedOperators, thirdPartyOperatorName).map((item) => {
    const businesses = normalizeOptionValues(byOperator?.[item.value]);
    return {
      operator: item.value,
      label: item.label,
      businessesText: businesses.length ? businesses.join("、") : "未选择异网业务",
    };
  });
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
  const exactTokens = [profile.user_id, profile.login_no, profile.user_name, profile.phone]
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
  const thirdPartyOperatorName = parsedOperators.thirdPartyOperatorName;
  const alienBusinessByOperator = parsedOperators.businessByOperator;
  const alienBusinessDetailByOperator = parsedOperators.detailByOperator;
  const productEntries = parseProductTypeNumber(item.product_type_number);
  const creatorProfile = buildReporterProfileFromUserInfo(item.user_info);

  const formSnapshot = cloneFormData({
    reporter_name: pickFirstFilled(creatorProfile.reporter_name, reporterProfile.reporter_name),
    reporter_district: pickFirstFilled(
      creatorProfile.reporter_district,
      reporterProfile.reporter_district,
    ),
    reporter_center: pickFirstFilled(
      creatorProfile.reporter_center,
      reporterProfile.reporter_center,
    ),
    group_type: pickFirstFilled(item.group_type),
    specific_industry: pickFirstFilled(item.specific_industry),
    specific_scene: pickFirstFilled(item.specific_scene),
    group_code: pickFirstFilled(item.group_code),
    group_name: pickFirstFilled(item.group_name),
    ownership_type: pickFirstFilled(item.belong_type, item.ownership_type),
    member_count: pickFirstFilled(item.group_member_count),
    current_local_business: splitMultiValueText(item.current_own_business),
    current_business_requirements: pickFirstFilled(
      item.current_business_requirements,
      item.customer_intent_business,
    ),
    alien_operator: selectedOperators,
    third_party_operator_name: thirdPartyOperatorName,
    pain_points: splitMultiValueText(item.customer_pain_points),
    potential_opportunity: splitMultiValueText(item.potential_opportunity),
    opportunity_amount: pickFirstFilled(item.potential_opportunity_amount),
    key_person_name: pickFirstFilled(item.contact_name),
    key_person_position: pickFirstFilled(item.contact_position),
    key_person_phone: pickFirstFilled(item.contact_phone),
    product_entries: productEntries,
    ...normalizeReportLocation(item),
  });

  const potentialText = splitMultiValueText(item.potential_opportunity).join(" / ");
  const workOrderNo = pickFirstFilled(
    item.work_order_no,
    item.work_order_number,
    item.order_no,
    item.ticket_no,
    WORK_ORDER_TITLE_PATTERN.test(String(item.title || "")) ? item.title : "",
    WORK_ORDER_TITLE_PATTERN.test(String(item.opportunity_title || "")) ? item.opportunity_title : "",
    WORK_ORDER_TITLE_PATTERN.test(String(item.summary_title || "")) ? item.summary_title : "",
  );
  const title =
    pickFirstFilled(item.title, item.opportunity_title, item.summary_title) ||
    [formSnapshot.specific_scene, potentialText].filter(Boolean).join(" · ") ||
    formSnapshot.group_code ||
    "商机记录";
  const alienBusinessSummaryText = buildAlienBusinessSummaries(
    selectedOperators,
    alienBusinessByOperator,
    thirdPartyOperatorName,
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
  const groupNameText =
    formSnapshot.group_name || getCachedGroupName(formSnapshot.group_code) || "未填写集团名称";

  return {
    id: String(rawId),
    rawId,
    rawItem: item,
    userId: pickFirstFilled(item.user_info?.user_id, item.user_id, item.userId),
    workOrderNo,
    title,
    closed: isClosed,
    flowStatus,
    flowInstanceId,
    statusText: isOpportunityPooled({ isClosed, flowStatus }) ? "已蓄水" : "待蓄水",
    actionText: isOpportunityPooled({ isClosed, flowStatus }) ? "已蓄水" : "点击继续完善",
    updatedAt: normalizeDateTimeText(
      pickFirstFilled(item.updated_at, item.update_time, item.created_at, item.record_date, item.report_date),
    ),
    reporterName: formSnapshot.reporter_name || reporterProfile.reporter_name || "当前用户",
    summary,
    groupNameText,
    sceneText: formSnapshot.specific_scene || "待补充具体场景",
    groupCode: formSnapshot.group_code || "未填写集团编码",
    potentialText: potentialText || "待补充潜在商机",
    amountText: formSnapshot.opportunity_amount ? `${formSnapshot.opportunity_amount} 万元` : "待补充",
    productCount: productEntries.length,
    formSnapshot,
    activeAlienOperator: selectedOperators[0] || "",
    alienBusinessByOperator,
    alienBusinessDetailByOperator,
  };
}

function buildSubmitButtonState(isClosed) {
  return {
    submitButtonText: isClosed ? "已蓄水" : "提交",
    submitButtonDisabled: Boolean(isClosed),
  };
}

function getOpportunityFlowStatus(item) {
  return String(item?.flow_status || item?.workflow_status || "").trim();
}

function isOpportunityFormLocked({ isClosed, flowStatus }) {
  const status = String(flowStatus || "").trim();
  return Boolean(isClosed) || status === "approved";
}

function isOpportunityPooled({ isClosed, flowStatus }) {
  const status = String(flowStatus || "").trim();
  return Boolean(isClosed) || status === "approved";
}

function getWorkflowStatusText(status) {
  const map = {
    draft: "草稿",
    pending: "待蓄水",
    approved: "已蓄水",
    rejected: "已驳回",
  };
  return map[String(status || "").trim()] || "未提交";
}

function shouldShowWorkflowEntry({ flowInstanceId, flowStatus }) {
  return Boolean(flowInstanceId) && String(flowStatus || "").trim() !== "draft";
}

function normalizeWorkflowRecords(records) {
  return (Array.isArray(records) ? records : []).map((item, index) => ({
    id: pickFirstFilled(item.id, item.record_id, item.node_id, index),
    nodeName: pickFirstFilled(item.node_name, item.nodeName, item.name, item.title, "审核节点"),
    actionText: pickFirstFilled(item.action_text, item.action, item.result, item.status, "已处理"),
    operatorName: pickFirstFilled(
      item.operator_name,
      item.operator,
      item.approver_name,
      item.user_name,
      "",
    ),
    comment: pickFirstFilled(item.comment, item.remark, item.opinion, ""),
    timeText: normalizeDateTimeText(
      pickFirstFilled(item.created_at, item.updated_at, item.time, item.action_time),
    ),
  }));
}

function getSubmitSuccessMessage(responseData) {
  const data = responseData && typeof responseData === "object" ? responseData : {};
  const status = String(data.flow_status || data.workflow_status || "").trim();
  const map = {
    pending: "提交成功，商机进入待蓄水",
    approved: "提交成功，商机已蓄水",
    rejected: "已驳回，请修改",
  };
  return map[status] || "提交成功";
}

module.exports = {
  buildAlienBusinessSummaries,
  buildOpportunityRecordFromApi,
  buildReporterProfileFromUser,
  buildReporterProfileFromUserInfo,
  buildSubmitButtonState,
  getOpportunityClosedFlag,
  getOpportunityFlowStatus,
  getSubmitSuccessMessage,
  getWorkflowStatusText,
  matchesCurrentUserOpportunity,
  normalizeDateTimeText,
  normalizeWorkflowRecords,
  parseProductTypeNumber,
  serializeProductTypeNumber,
  shouldShowWorkflowEntry,
  splitMultiValueText,
  isOpportunityFormLocked,
  isOpportunityPooled,
};
