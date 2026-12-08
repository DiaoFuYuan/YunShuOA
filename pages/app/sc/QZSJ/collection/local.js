const auth = require("../../../../../utils/session/auth");
const FIELDS = [
  "form",
  "counters",
  "photos",
  "files",
  "attachments",
  "relatedClauseArr",
  "activeTypeLabel",
  "reportTypeOptions",
  "submittedRecord",
];
const clone = (value) => JSON.parse(JSON.stringify(value));

// Unsubmitted drafts live only in app memory, isolated by the authenticated user.
function owner() {
  if (!auth.isLoggedIn()) return "";
  const user = auth.getUserInfo() || {};
  return String(user.user_id || user.id || user.userId || auth.getToken());
}
function drafts() {
  const app = getApp();
  app.globalData = app.globalData || {};
  app.globalData.collectionRemoteDrafts = app.globalData.collectionRemoteDrafts || {};
  return app.globalData.collectionRemoteDrafts;
}
function key(kind, identity) {
  return JSON.stringify([kind, identity]);
}
function keepDraft(page, kind) {
  const identity = page.collectionOwner;
  if (!identity || identity !== owner()) return;
  const data = {};
  FIELDS.forEach((field) => {
    if (page.data[field] !== undefined) data[field] = page.data[field];
  });
  drafts()[key(kind, identity)] = clone({
    data,
    typeDrafts: page.typeDrafts || {},
    submission: page.collectionSubmission || null,
  });
}
function restoreDraft(page, kind) {
  page.collectionOwner = owner();
  const saved = drafts()[key(kind, page.collectionOwner)];
  if (!saved) return;
  page.typeDrafts = clone(saved.typeDrafts);
  page.collectionSubmission = clone(saved.submission);
  page.setData(clone(saved.data));
}
function clearDraft(page, kind) {
  delete drafts()[key(kind, page.collectionOwner)];
  page.collectionSubmission = null;
}
function goBack() {
  if (getCurrentPages().length > 1) wx.navigateBack();
  else wx.switchTab({ url: "/pages/app/index" });
}

module.exports = { owner, keepDraft, restoreDraft, clearDraft, goBack };
