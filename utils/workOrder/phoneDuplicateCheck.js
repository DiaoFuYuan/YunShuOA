const { request } = require("../network/request");

const PHONE_QUERY_PAGE_SIZE = 100;
const PHONE_SOURCES = [
  {
    endpoint: "/sc_ckxs/",
    label: "触客蓄水",
    fields: ["contact_phone"],
  },
  {
    endpoint: "/sc_qjgl/",
    label: "弃降管理",
    fields: ["local_number", "remote_number"],
  },
  {
    endpoint: "/sc_xcbj/",
    label: "现场办结",
    fields: ["phone_number"],
  },
];

function normalizePhone(value) {
  return String(value || "").trim();
}

function isCompleteMobile(value) {
  return /^1\d{10}$/.test(normalizePhone(value));
}

function extractListBody(response) {
  const responseData = response?.data || {};
  return responseData.data && typeof responseData.data === "object"
    ? responseData.data
    : responseData;
}

function findExactPhoneMatch(rows, phone, source) {
  const normalizedPhone = normalizePhone(phone);
  return (Array.isArray(rows) ? rows : []).find((row) =>
    source.fields.some((field) => normalizePhone(row?.[field]) === normalizedPhone),
  );
}

async function findDuplicateInSource(phone, source, requestFn) {
  async function inspectPage(pageNum, loadedCount) {
    const response = await requestFn({
      url: source.endpoint,
      method: "GET",
      data: {
        ...(source.endpoint === "/sc_qjgl/" ? {} : { keyword: phone }),
        page_num: pageNum,
        page_size: PHONE_QUERY_PAGE_SIZE,
      },
    });
    if (response?.statusCode !== 200) {
      const message = response?.data?.detail || response?.data?.msg || "号码查重失败";
      throw new Error(message);
    }

    const body = extractListBody(response);
    if (!Array.isArray(body.rows)) throw new Error("号码查重未返回记录列表");
    const rows = body.rows;
    const matchedRow = findExactPhoneMatch(rows, phone, source);
    if (matchedRow) {
      return {
        duplicate: true,
        source: source.label,
      };
    }

    const nextLoadedCount = loadedCount + rows.length;
    const total = body.total == null ? Infinity : Number(body.total);
    if (rows.length > 0 && nextLoadedCount < total) {
      return inspectPage(pageNum + 1, nextLoadedCount);
    }
    return { duplicate: false, source: "" };
  }

  return inspectPage(1, 0);
}

async function checkPhoneDuplicate(phone, options = {}) {
  const normalizedPhone = normalizePhone(phone);
  if (!isCompleteMobile(normalizedPhone)) {
    throw new Error("请输入正确的11位手机号码");
  }

  const requestFn = options.requestFn || request;
  const results = await Promise.all(
    PHONE_SOURCES.filter((source) => !options.endpoint || source.endpoint === options.endpoint)
      .map((source) => findDuplicateInSource(normalizedPhone, source, requestFn)),
  );
  return results.find((result) => result.duplicate) || { duplicate: false, source: "" };
}

function getDuplicatePhoneMessage(phone, result) {
  const sourceText = result?.source ? `（${result.source}）` : "";
  return `号码 ${normalizePhone(phone)} 已存在${sourceText}，不允许重复提交`;
}

module.exports = {
  checkPhoneDuplicate,
  findExactPhoneMatch,
  getDuplicatePhoneMessage,
  isCompleteMobile,
  normalizePhone,
};
