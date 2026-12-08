const api = require("./api");
const auth = require("../../../../../utils/session/auth");
const draft = require("./local");

const text = (value) => String(value || "").trim();
const notify = (message) => wx.showToast({ title: message, icon: "none" });

function assertActive(page) {
  if (page.collectionDisposed || !draft.owner() || draft.owner() !== page.collectionOwner) {
    throw new Error("登录状态已变化，请重新进入页面");
  }
}

async function checkAccess(page, kind) {
  if (page.data.submitting) return;
  if (page.accessPromise) return page.accessPromise;
  if (page.collectionOwner !== draft.owner()) {
    page.onContinue();
    draft.restoreDraft(page, kind);
  }
  page.setData({ accessAllowed: false, checkingAccess: true, accessMessage: "" });
  page.accessPromise = (async () => {
    if (!auth.ensureLogin()) throw new Error("请先登录后使用");
    await api.list(kind, { page: 1, page_size: 1 });
    assertActive(page);
    page.setData({ accessAllowed: true });
  })()
    .catch((error) => {
      if (!page.collectionDisposed)
        page.setData({ accessMessage: error.message || "权限验证失败，请重试" });
    })
    .finally(() => {
      if (!page.collectionDisposed) page.setData({ checkingAccess: false });
      page.accessPromise = null;
    });
  return page.accessPromise;
}

// 原生选择器返回会触发 onShow，等待本次权限验证，避免合法附件被静默丢弃。
async function acceptPickedFiles(page, owner, accept) {
  if (page.accessPromise) await page.accessPromise;
  if (page.collectionDisposed || owner !== page.collectionOwner || owner !== draft.owner()) return;
  if (!page.data.accessAllowed) {
    notify(page.data.accessMessage || "请先完成权限验证");
    return;
  }
  accept();
}

function payloadFor(kind, form) {
  if (kind === "intel")
    return {
      info_type: form.infoType,
      info_name: text(form.infoName),
      info_brief: text(form.infoBrief),
    };
  const payload = { type: form.type, collected_at: form.collectedAt };
  if (form.type === "propaganda")
    return {
      ...payload,
      category: text(form.category === "__custom__" ? form.categoryCustom : form.category),
      location: text(form.location),
      feedback: text(form.feedback),
    };
  return {
    ...payload,
    reported_from: text(form.reportedFrom).toUpperCase(),
    report_type: text(form.reportType === "__custom__" ? form.reportTypeCustom : form.reportType),
    appeal_number: text(form.appealNumber),
    report_problem: text(form.reportProblem),
    evidence_point: text(form.evidencePoint),
    ...(form.type === "handling" ? { related_clause: text(form.relatedClause) } : {}),
  };
}

function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === "x" ? random : (random & 3) | 8).toString(16);
  });
}

function attachments(page, kind) {
  return kind === "intel" ? page.data.photos.concat(page.data.files) : page.data.attachments;
}
function patchFile(page, kind, id, changes) {
  if (page.collectionDisposed) return;
  const lists = kind === "intel" ? ["photos", "files"] : ["attachments"];
  lists.forEach((list) => {
    const index = page.data[list].findIndex((item) => item.id === id);
    if (index >= 0)
      page.setData({ [`${list}[${index}]`]: { ...page.data[list][index], ...changes } });
  });
}

async function submit(page, kind) {
  assertActive(page);
  if (!page.data.accessAllowed) throw new Error("请先完成权限验证");
  if (page.data.submittedRecord) return page.data.submittedRecord;
  const fields = payloadFor(kind, page.data.form);
  const items = attachments(page, kind);
  const signature = JSON.stringify({ fields, ids: items.map((item) => item.id) });
  if (page.collectionSubmission?.signature !== signature) {
    // An earlier request may have committed before timing out. A changed submission
    // needs fresh attachments rather than binding those files to another record.
    if (page.collectionSubmission?.sent)
      items.forEach((item) => patchFile(page, kind, item.id, { fileId: "", uploadedAt: "" }));
    page.collectionSubmission = { signature, key: uuid(), sent: false };
  }
  draft.keepDraft(page, kind);
  const refs = [];
  for (const item of attachments(page, kind)) {
    assertActive(page);
    let id = item.fileId;
    // Unbound files expire after 24h; keep files used by an uncertain POST for
    // idempotent replay, which must use exactly the original request body.
    if (
      id &&
      !page.collectionSubmission.sent &&
      Date.now() - Number(item.uploadedAt || 0) > 23 * 3600000
    )
      id = "";
    if (!id) {
      patchFile(page, kind, item.id, { status: "uploading", progress: 0 });
      try {
        const file = await api.upload(kind, item, fields.type, (progress) =>
          patchFile(page, kind, item.id, { progress }),
        );
        assertActive(page);
        id = file.file_id;
        patchFile(page, kind, item.id, {
          fileId: id,
          uploadedAt: Date.now(),
          remote: file,
          status: "uploaded",
          progress: 100,
        });
        draft.keepDraft(page, kind);
      } catch (error) {
        patchFile(page, kind, item.id, { status: "failed" });
        throw error;
      }
    }
    refs.push({ file_id: id });
  }
  assertActive(page);
  page.collectionSubmission.sent = true;
  page.collectionSubmission.payload = page.collectionSubmission.payload || {
    ...fields,
    attachments: refs,
  };
  draft.keepDraft(page, kind);
  let record;
  try {
    record = await api.create(
      kind,
      page.collectionSubmission.payload,
      page.collectionSubmission.key,
    );
  } catch (error) {
    if (["FILE_NOT_FOUND", "FILE_STATUS_INVALID"].includes(error.code)) {
      items.forEach((item) => patchFile(page, kind, item.id, { fileId: "" }));
      page.collectionSubmission = null;
    }
    if (error.statusCode === 403 || error.statusCode === 401)
      page.setData({ accessAllowed: false, accessMessage: error.message });
    throw error;
  }
  assertActive(page);
  if (!record?.receipt_no || record.id == null) throw new Error("提交响应不完整，请重试确认结果");
  page.setData({ submittedRecord: record });
  draft.keepDraft(page, kind);
  return record;
}

async function removeAttachment(page, list, id) {
  if (page.data.submitting || page.data.submittedRecord || page.removingFile) return;
  const item = page.data[list].find((file) => file.id === id);
  if (!item) return;
  page.removingFile = true;
  try {
    assertActive(page);
    if (item.fileId) {
      try {
        await api.removeFile(item.fileId);
      } catch (error) {
        if (error.statusCode !== 404) throw error;
      }
    }
    if (!page.collectionDisposed)
      page.setData({ [list]: page.data[list].filter((file) => file.id !== id) });
  } catch (error) {
    notify(error.message);
  } finally {
    page.removingFile = false;
  }
}

async function preview(page, { list, id }) {
  const items = page.data[list] || [];
  const file = items.find((item) => item.id === id);
  if (!file) return;
  try {
    if (file.type === "image") {
      let url = file.localPath;
      if (file.fileId) url = (await api.fileMeta(file.fileId)).preview_url;
      if (!url) throw new Error("附件预览链接不可用，请重试");
      wx.previewImage({ current: url, urls: [url] });
    } else if (/\.(pdf|docx?|xlsx?|pptx?)$/i.test(file.name)) {
      let filePath = file.localPath;
      if (file.fileId) {
        const meta = await api.fileMeta(file.fileId);
        filePath = await new Promise((resolve, reject) =>
          wx.downloadFile({
            url: meta.url,
            header: { Authorization: `Bearer ${auth.getToken()}` },
            success: (response) =>
              response.statusCode === 200
                ? resolve(response.tempFilePath)
                : reject(new Error("文件下载失败")),
            fail: () => reject(new Error("文件下载失败")),
          }),
        );
      }
      wx.openDocument({ filePath, showMenu: true, fail: () => notify("文件暂时无法预览") });
    } else notify("该格式暂不支持预览");
  } catch (error) {
    notify(error.message);
  }
}

async function refreshMedia(page, { list, id }) {
  const file = (page.data[list] || []).find((item) => item.id === id);
  if (!file?.fileId) return;
  page.mediaRefreshTimes = page.mediaRefreshTimes || {};
  const lastRefresh = page.mediaRefreshTimes[id] || 0;
  if (Date.now() - lastRefresh < 10000) return;
  page.mediaRefreshTimes[id] = Date.now();
  try {
    assertActive(page);
    const remote = await api.fileMeta(file.fileId);
    assertActive(page);
    patchFile(page, list === "attachments" ? "evidence" : "intel", id, { remote });
  } catch (error) {
    notify(error.message);
  }
}

async function submitWithLoading(page, kind) {
  wx.showLoading({ title: "正在提交中", mask: true });
  try {
    return await submit(page, kind);
  } finally {
    wx.hideLoading();
  }
}

module.exports = { checkAccess, acceptPickedFiles, payloadFor, submit, submitWithLoading, removeAttachment, preview, refreshMedia };
