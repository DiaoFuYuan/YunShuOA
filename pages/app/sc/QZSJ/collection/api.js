const { request, uploadFile, buildUrl, buildTrustedFileUrl } = require("../../../../../utils/network/request");

const PATHS = { intel: "/sc_ljsj/", evidence: "/sc_qzsj/" };
const MODULES = { intel: "ljsj", evidence: "qzsj" };
const FILES = "/sc_collection/files";

function pathFor(kind) {
  if (!PATHS[kind]) throw new Error("未知收集模块");
  return PATHS[kind];
}

function apiError(response) {
  const body = response?.data || {};
  const detail = Array.isArray(body.detail)
    ? body.detail
        .map((item) => item.msg)
        .filter(Boolean)
        .join("；")
    : body.detail;
  const error = new Error(detail || body.message || response?.errMsg || "请求失败，请重试");
  error.statusCode = response?.statusCode;
  error.code = body.error_code || "";
  return error;
}

async function call(options) {
  let response;
  try {
    response = await request(options);
  } catch (error) {
    throw apiError(error);
  }
  if (response.statusCode < 200 || response.statusCode >= 300) throw apiError(response);
  return response.data;
}

function fileUrl(value) {
  if (!value) return "";
  const base = buildUrl("");
  const match = /^(https?:\/\/[^/]+)(\/.*)?$/.exec(base);
  const prefix = match?.[2] || "";
  const url = prefix && value.startsWith(`${prefix}/`) ? `${match[1]}${value}` : value;
  return buildTrustedFileUrl(url);
}

function normalizeFile(file) {
  return { ...file, url: fileUrl(file.url), preview_url: fileUrl(file.preview_url) };
}

async function upload(kind, file, evidenceType, onProgress) {
  pathFor(kind);
  let response;
  try {
    response = await uploadFile({
      url: `${FILES}/upload`,
      filePath: file.localPath,
      name: "file",
      formData: {
        category: kind,
        name: file.name,
        ...(kind === "evidence" ? { evidence_type: evidenceType } : {}),
      },
      onProgress,
      timeout: 600000,
    });
  } catch (error) {
    throw apiError(error);
  }
  if (response.statusCode < 200 || response.statusCode >= 300) throw apiError(response);
  if (!response.data?.file_id) throw new Error("上传响应缺少附件编号，请重试");
  return normalizeFile(response.data);
}

async function list(kind, params = {}) {
  const result = await call({ url: pathFor(kind), data: { page: 1, page_size: 20, ...params } });
  if (!Array.isArray(result?.rows) || typeof result.total !== "number") {
    throw new Error("记录列表响应格式不正确，请稍后重试");
  }
  return result;
}
function detail(kind, id) {
  return call({ url: `${pathFor(kind)}${encodeURIComponent(id)}` });
}
function create(kind, data, key) {
  return call({ url: pathFor(kind), method: "POST", data, header: { "X-Idempotency-Key": key } });
}
function update(kind, id, data) {
  return call({ url: `${pathFor(kind)}${encodeURIComponent(id)}`, method: "PUT", data });
}
function remove(kind, id) {
  return call({ url: `${pathFor(kind)}${encodeURIComponent(id)}`, method: "DELETE" });
}
async function fileMeta(id) {
  return normalizeFile(await call({ url: `${FILES}/${encodeURIComponent(id)}` }));
}
function removeFile(id) {
  return call({ url: `${FILES}/${encodeURIComponent(id)}`, method: "DELETE" });
}
function adminPath(kind, id = "") {
  pathFor(kind);
  return `/sc_collection/admin/reports/${MODULES[kind]}/${encodeURIComponent(id)}`;
}
const admin = {
  list(kind, params = {}) {
    pathFor(kind);
    return call({
      url: "/sc_collection/admin/reports",
      data: { ...params, module: MODULES[kind] },
    });
  },
  detail: (kind, id) => call({ url: adminPath(kind, id) }),
  review: (kind, id, remark = "") =>
    call({ url: `${adminPath(kind, id)}/review`, method: "POST", data: { remark } }),
  remove: (kind, id) => call({ url: adminPath(kind, id), method: "DELETE" }),
};

module.exports = {
  list,
  detail,
  create,
  update,
  remove,
  upload,
  fileMeta,
  removeFile,
  fileUrl,
  admin,
};
