const { normalizeOptionValues, isIntegerNumberText, isDecimalNumberText } = require("../../opportunityFields");
const { getReportLocationValidationMessage } = require("./location");

function isValidMainlandMobile(value) {
  return /^1[3-9]\d{9}$/.test(String(value || "").trim());
}

function createAlienBusinessDetail(source = {}) {
  return {
    handling_path: String(source.handling_path || "").trim(),
    business_price:
      source.business_price === undefined || source.business_price === null
        ? ""
        : String(source.business_price).trim(),
    contract_expire: String(source.contract_expire || "").trim(),
  };
}

function validateDraftOpportunityForm({
  formData = {},
  groupCodeMode = "",
  groupFieldPayload = {},
  rawSelectedOperators = [],
  thirdPartyOperatorName = "",
  productEntries = [],
} = {}) {
  if (
    rawSelectedOperators.indexOf("三方运营商") !== -1 &&
    !String(thirdPartyOperatorName || "").trim()
  ) {
    return { valid: false, message: "请填写三方运营商名称" };
  }

  const incompleteProductEntry = (Array.isArray(productEntries) ? productEntries : []).find(
    (item) => !item.product_type || !item.product_code,
  );
  if (incompleteProductEntry) {
    return { valid: false, message: "请完整填写产品类型和产品号" };
  }

  if (formData.key_person_phone && !isValidMainlandMobile(formData.key_person_phone)) {
    return { valid: false, message: "请填写正确的联系电话" };
  }

  if (groupCodeMode === "陌拜" && !groupFieldPayload.group_name) {
    return { valid: false, message: "请填写集团名称" };
  }

  if (groupCodeMode !== "陌拜" && !isIntegerNumberText(formData.group_code)) {
    return { valid: false, message: "集团编码必须为数字" };
  }

  if (formData.member_count && !isIntegerNumberText(formData.member_count)) {
    return { valid: false, message: "集团成员数量必须为数字" };
  }

  if (formData.opportunity_amount && !isDecimalNumberText(formData.opportunity_amount)) {
    return { valid: false, message: "潜在商机金额必须为数字" };
  }

  return { valid: true, message: "" };
}

function validateSubmitOpportunityForm({
  formData = {},
  groupCodeMode = "",
  rawSelectedOperators = [],
  thirdPartyOperatorName = "",
  productEntries = [],
  byOperator = {},
  detailByOperator = {},
  editingOpportunityId = "",
} = {}) {
  if (
    rawSelectedOperators.indexOf("三方运营商") !== -1 &&
    !String(thirdPartyOperatorName || "").trim()
  ) {
    return { valid: false, message: "请填写三方运营商名称" };
  }

  if (editingOpportunityId && (Array.isArray(productEntries) ? productEntries : []).length === 0) {
    // WHY: 未闭环卡片必须通过补录产品形成闭环，缺少产品时继续提交会生成无法落地的审核数据。
    return { valid: false, message: "请填写产品信息" };
  }

  const incompleteProductEntry = (Array.isArray(productEntries) ? productEntries : []).find(
    (item) => !item.product_type || !item.product_code,
  );
  if (incompleteProductEntry) {
    return { valid: false, message: "请完整填写产品类型和产品号" };
  }

  const requiredFields = [
    { key: "group_type", label: "集团类型" },
    { key: "specific_industry", label: "具体行业" },
    { key: "ownership_type", label: "所属类型" },
    { key: "member_count", label: "集团成员数量" },
    { key: "alien_operator", label: "异网运营商" },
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

  if (groupCodeMode === "陌拜") {
    requiredFields.push({ key: "group_name", label: "集团名称" });
  } else {
    requiredFields.push({ key: "group_code", label: "集团编码" });
  }

  const missingField = requiredFields.find((field) => {
    const value = formData[field.key];
    return !value || (Array.isArray(value) && value.length === 0);
  });
  if (missingField) {
    return { valid: false, message: `请填写${missingField.label}` };
  }

  if (groupCodeMode !== "陌拜" && !isIntegerNumberText(formData.group_code)) {
    return { valid: false, message: "集团编码必须为数字" };
  }

  if (!isIntegerNumberText(formData.member_count)) {
    return { valid: false, message: "集团成员数量必须为数字" };
  }

  if (!isDecimalNumberText(formData.opportunity_amount)) {
    return { valid: false, message: "潜在商机金额必须为数字" };
  }

  if (!isValidMainlandMobile(formData.key_person_phone)) {
    return { valid: false, message: "请填写正确的联系电话" };
  }

  const reportLocationMessage = getReportLocationValidationMessage(formData);
  if (reportLocationMessage) {
    return { valid: false, message: reportLocationMessage };
  }

  const operatorWithoutBusiness = rawSelectedOperators.find(
    (operator) => normalizeOptionValues(byOperator[operator]).length === 0,
  );
  if (operatorWithoutBusiness) {
    return {
      valid: false,
      message: `请填写${operatorWithoutBusiness}对应的异网业务情况`,
    };
  }

  const businessMissingField = rawSelectedOperators.reduce((missing, operator) => {
    if (missing) return missing;
    const businesses = normalizeOptionValues(byOperator[operator]);
    const operatorDetails = detailByOperator[operator] || {};
    for (let index = 0; index < businesses.length; index += 1) {
      const business = businesses[index];
      const detail = createAlienBusinessDetail(operatorDetails[business]);
      if (!detail.handling_path) {
        return { operator, business, label: "办理路径" };
      }
      if (!detail.business_price) {
        return { operator, business, label: "资费价格" };
      }
      if (!detail.contract_expire) {
        return { operator, business, label: "合约到期时间" };
      }
    }
    return null;
  }, null);

  if (businessMissingField) {
    return {
      valid: false,
      message: `请填写${businessMissingField.operator}${businessMissingField.business}的${businessMissingField.label}`,
    };
  }

  return { valid: true, message: "" };
}

module.exports = {
  validateDraftOpportunityForm,
  validateSubmitOpportunityForm,
};
