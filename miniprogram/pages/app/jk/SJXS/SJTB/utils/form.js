const {
  normalizeOptionValues,
  pickFirstFilled,
} = require("../../opportunityFields");

let productEntrySeed = 0;

function createEmptyReportLocation() {
  return {
    report_location_name: "",
    report_location_address: "",
    report_location_latitude: "",
    report_location_longitude: "",
    report_location_accuracy: "",
    report_location_distance: "",
    report_location_time: "",
    report_current_latitude: "",
    report_current_longitude: "",
    photo_checkin_temp_path: "",
    photo_checkin_time: "",
    photo_checkin_location_text: "",
  };
}

function normalizeReportLocation(source = {}) {
  return {
    report_location_name: pickFirstFilled(
      source.report_location_name,
      source.location_name,
      source.location,
    ),
    report_location_address: pickFirstFilled(
      source.report_location_address,
      source.location_address,
    ),
    report_location_latitude: pickFirstFilled(
      source.report_location_latitude,
      source.location_latitude,
    ),
    report_location_longitude: pickFirstFilled(
      source.report_location_longitude,
      source.location_longitude,
    ),
    report_location_accuracy: pickFirstFilled(
      source.report_location_accuracy,
      source.location_accuracy,
    ),
    report_location_distance: pickFirstFilled(
      source.report_location_distance,
      source.location_distance,
    ),
    report_location_time: pickFirstFilled(
      source.report_location_time,
      source.location_time,
    ),
    report_current_latitude: pickFirstFilled(
      source.report_current_latitude,
      source.current_latitude,
    ),
    report_current_longitude: pickFirstFilled(
      source.report_current_longitude,
      source.current_longitude,
    ),
  };
}

function createProductEntry(productType = "", productCode = "") {
  productEntrySeed += 1;
  return {
    id: `product-${Date.now()}-${productEntrySeed}`,
    product_type: String(productType || "").trim(),
    product_code: String(productCode || "").trim(),
  };
}

function cloneProductEntries(entries, includeEmpty = false) {
  return (Array.isArray(entries) ? entries : [])
    .map((item) =>
      createProductEntry(
        item?.product_type || item?.productType || "",
        item?.product_code || item?.product_no || item?.productNo || item?.product_number || "",
      ),
    )
    .filter((item) => includeEmpty || item.product_type || item.product_code);
}

function normalizeDemandText(value) {
  if (Array.isArray(value)) {
    return normalizeOptionValues(value).join(";");
  }

  return value == null ? "" : String(value);
}

function createInitialFormData() {
  return {
    ...createEmptyReportLocation(),
    reporter_name: "",
    reporter_district: "",
    reporter_center: "",
    group_type: "",
    specific_industry: "",
    specific_scene: "",
    group_code: "",
    group_name: "",
    ownership_type: "",
    member_count: "",
    current_local_business: [],
    current_business_requirements: "",
    current_alien_business: [],
    alien_operator: [],
    third_party_operator_name: "",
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
  return {
    ...createInitialFormData(),
    ...formSource,
    ...normalizeReportLocation(formSource),
    current_local_business: normalizeOptionValues(formSource.current_local_business),
    current_business_requirements: normalizeDemandText(
      formSource.current_business_requirements || formSource.customer_intent_business,
    ),
    current_alien_business: normalizeOptionValues(formSource.current_alien_business),
    alien_operator: normalizeOptionValues(formSource.alien_operator),
    pain_points: normalizeOptionValues(formSource.pain_points),
    potential_opportunity: normalizeOptionValues(formSource.potential_opportunity),
    product_entries: cloneProductEntries(formSource.product_entries, false),
  };
}

function clearPhotoCheckinFields(formData = {}) {
  return {
    ...formData,
    photo_checkin_temp_path: "",
    photo_checkin_time: "",
    photo_checkin_location_text: "",
  };
}

function buildGroupFieldPayload(formData, groupCodeMode) {
  const normalizedGroupCode = String(formData?.group_code || "").trim();
  const normalizedGroupName = String(formData?.group_name || "").trim();

  // v5 契约要求陌拜场景必须拆分为固定标记 + 用户填写的集团名称，
  // 不能再把名称直接塞进 group_code，否则详情回填和后端检索都会混淆字段语义。
  if (groupCodeMode === "陌拜") {
    return {
      group_code: "陌拜",
      group_name: normalizedGroupName,
    };
  }

  return {
    group_code: normalizedGroupCode,
    group_name: normalizedGroupName,
  };
}

module.exports = {
  buildGroupFieldPayload,
  clearPhotoCheckinFields,
  cloneFormData,
  cloneProductEntries,
  createEmptyReportLocation,
  createInitialFormData,
  createProductEntry,
  normalizeReportLocation,
};
