const { normalizeOptionValues } = require("./opportunityFields");

const OPERATOR_LABEL_TO_TYPE = {
  电信: "telecom",
  联通: "unicom",
  广电: "guangdian",
  三方运营商: "other",
  其他运营商: "other",
};

const OPERATOR_TYPE_TO_LABEL = {
  telecom: "电信",
  unicom: "联通",
  guangdian: "广电",
  other: "三方运营商",
};

const BUSINESS_LABEL_TO_TYPE = {
  专线: "zhuanxian",
  宽带类: "kuandai",
  公有云: "gongyouyun",
  物联网: "wulianwang",
  IDC: "idc",
  FTTO: "ftto",
  千里眼: "qianliyan",
  短彩类: "duancai",
};

const BUSINESS_TYPE_TO_LABEL = {
  zhuanxian: "专线",
  kuandai: "宽带类",
  gongyouyun: "公有云",
  wulianwang: "物联网",
  idc: "IDC",
  ftto: "FTTO",
  qianliyan: "千里眼",
  duancai: "短彩类",
};

function toNumberOrUndefined(value) {
  if (value === null || value === undefined || value === "") return undefined;
  const normalized = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(normalized) ? normalized : undefined;
}

function stringifyValue(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function normalizeExpireDate(value) {
  const text = stringifyValue(value);
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}$/.test(text)) return `${text}-01`;
  return text;
}

function buildSjxsOperatorsPayload({
  selectedOperators,
  thirdPartyOperatorName = "",
  businessByOperator,
  detailByOperator,
} = {}) {
  return normalizeOptionValues(selectedOperators)
    .map((operator) => {
      const operatorType = OPERATOR_LABEL_TO_TYPE[operator] || OPERATOR_LABEL_TO_TYPE[thirdPartyOperatorName] || "";
      if (!operatorType) return null;

      const businesses = normalizeOptionValues(businessByOperator?.[operator])
        .map((business) => {
          const businessType = BUSINESS_LABEL_TO_TYPE[business];
          if (!businessType) return null;

          const detail = detailByOperator?.[operator]?.[business] || {};
          const row = {
            business_type: businessType,
          };
          const path = stringifyValue(detail.handling_path);
          const price = toNumberOrUndefined(detail.business_price);
          const expire = normalizeExpireDate(detail.contract_expire);

          if (path) row.path = path;
          if (price !== undefined) row.price = price;
          if (expire) row.expire = expire;

          return row;
        })
        .filter(Boolean);

      const row = {
        operator_type: operatorType,
        businesses,
      };
      if (operatorType === "other") {
        row.operator_name = stringifyValue(thirdPartyOperatorName);
      }
      return row;
    })
    .filter(Boolean);
}

function parseSjxsOperatorsResponse(operators) {
  const selectedOperators = [];
  const businessByOperator = {};
  const detailByOperator = {};
  let thirdPartyOperatorName = "";

  (Array.isArray(operators) ? operators : []).forEach((operatorRow) => {
    const operatorType = stringifyValue(operatorRow?.operator_type);
    const operatorLabel = OPERATOR_TYPE_TO_LABEL[operatorType];
    if (!operatorLabel) return;

    if (selectedOperators.indexOf(operatorLabel) === -1) {
      selectedOperators.push(operatorLabel);
    }
    if (operatorType === "other") {
      thirdPartyOperatorName = stringifyValue(operatorRow.operator_name);
    }

    businessByOperator[operatorLabel] = [];
    detailByOperator[operatorLabel] = {};

    (Array.isArray(operatorRow.businesses) ? operatorRow.businesses : []).forEach((businessRow) => {
      const businessLabel = BUSINESS_TYPE_TO_LABEL[stringifyValue(businessRow?.business_type)];
      if (!businessLabel) return;

      businessByOperator[operatorLabel].push(businessLabel);
      detailByOperator[operatorLabel][businessLabel] = {
        handling_path: stringifyValue(businessRow.path),
        business_price: stringifyValue(businessRow.price),
        contract_expire: stringifyValue(businessRow.expire),
      };
    });
  });

  return {
    selectedOperators,
    thirdPartyOperatorName,
    businessByOperator,
    detailByOperator,
  };
}

module.exports = {
  normalizeExpireDate,
  buildSjxsOperatorsPayload,
  parseSjxsOperatorsResponse,
};
