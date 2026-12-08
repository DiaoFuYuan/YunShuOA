const SJXS_DRAFT_STORAGE_KEY = "SJXS_LOCAL_DRAFTS";

function readLocalDraftOpportunityItems() {
  if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") return [];
  try {
    const drafts = wx.getStorageSync(SJXS_DRAFT_STORAGE_KEY);
    return Array.isArray(drafts) ? drafts.filter(Boolean) : [];
  } catch (error) {
    console.error("SJXS local draft read failed:", error);
    return [];
  }
}

function writeLocalDraftOpportunityItems(drafts) {
  if (typeof wx === "undefined" || typeof wx.setStorageSync !== "function") return;
  wx.setStorageSync(SJXS_DRAFT_STORAGE_KEY, Array.isArray(drafts) ? drafts : []);
}

function removeLocalDraftOpportunity(draftId) {
  const id = String(draftId || "").trim();
  if (!id) return;
  writeLocalDraftOpportunityItems(readLocalDraftOpportunityItems().filter((item) => item?.id !== id));
}

function findLocalDraftOpportunity(draftId) {
  const id = String(draftId || "").trim();
  if (!id) return null;
  return readLocalDraftOpportunityItems().find((item) => item?.id === id) || null;
}

module.exports = {
  readLocalDraftOpportunityItems,
  writeLocalDraftOpportunityItems,
  removeLocalDraftOpportunity,
  findLocalDraftOpportunity,
};
