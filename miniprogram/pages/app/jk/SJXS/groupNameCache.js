const GROUP_NAME_CACHE_KEY = "SJXS_GROUP_NAME_BY_CODE";
const OPPORTUNITY_GROUP_PATCH_CACHE_KEY = "SJXS_OPPORTUNITY_GROUP_PATCHES";

function normalizeText(value) {
  return String(value || "").trim();
}

function readGroupNameCache() {
  if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") {
    return {};
  }
  try {
    const cached = wx.getStorageSync(GROUP_NAME_CACHE_KEY);
    return cached && typeof cached === "object" && !Array.isArray(cached) ? cached : {};
  } catch (error) {
    return {};
  }
}

function getCachedGroupName(groupCode) {
  const code = normalizeText(groupCode);
  if (!code) return "";
  const cached = readGroupNameCache();
  return normalizeText(cached[code]);
}

function setCachedGroupName(groupCode, groupName) {
  const code = normalizeText(groupCode);
  const name = normalizeText(groupName);
  if (!code || !name) return;
  if (typeof wx === "undefined" || typeof wx.setStorageSync !== "function") {
    return;
  }
  try {
    wx.setStorageSync(GROUP_NAME_CACHE_KEY, {
      ...readGroupNameCache(),
      [code]: name,
    });
  } catch (error) {
    // 缓存失败不影响提交流程。
  }
}

function getOpportunityPatchId(itemOrId) {
  if (!itemOrId || typeof itemOrId !== "object") {
    return normalizeText(itemOrId);
  }
  return normalizeText(
    itemOrId.id ||
      itemOrId.row_id ||
      itemOrId.pk ||
      itemOrId.record_id ||
      itemOrId.opportunity_id ||
      itemOrId.sjxs_id,
  );
}

function readOpportunityGroupPatchCache() {
  if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") {
    return {};
  }
  try {
    const cached = wx.getStorageSync(OPPORTUNITY_GROUP_PATCH_CACHE_KEY);
    return cached && typeof cached === "object" && !Array.isArray(cached) ? cached : {};
  } catch (error) {
    return {};
  }
}

function getCachedOpportunityGroupPatch(itemOrId) {
  const id = getOpportunityPatchId(itemOrId);
  if (!id) return null;

  const cached = readOpportunityGroupPatchCache();
  const patch = cached[id];
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return null;

  const groupCode = normalizeText(patch.group_code);
  const groupName = normalizeText(patch.group_name);
  if (!groupCode) return null;

  return {
    group_code: groupCode,
    group_name: groupName,
  };
}

function setCachedOpportunityGroupPatch(itemOrId, payload) {
  const id = getOpportunityPatchId(itemOrId);
  const groupCode = normalizeText(payload?.group_code);
  const groupName = normalizeText(payload?.group_name);
  if (!id || !groupCode) return;
  if (typeof wx === "undefined" || typeof wx.setStorageSync !== "function") {
    return;
  }

  try {
    wx.setStorageSync(OPPORTUNITY_GROUP_PATCH_CACHE_KEY, {
      ...readOpportunityGroupPatchCache(),
      [id]: {
        group_code: groupCode,
        group_name: groupName,
      },
    });
    if (groupCode !== "陌拜" && groupName) {
      setCachedGroupName(groupCode, groupName);
    }
  } catch (error) {
    // 缓存失败不影响提交流程。
  }
}

function applyCachedOpportunityGroupPatch(item) {
  const patch = getCachedOpportunityGroupPatch(item);
  if (!patch) return item;
  return {
    ...item,
    group_code: patch.group_code,
    group_name: patch.group_name,
  };
}

module.exports = {
  GROUP_NAME_CACHE_KEY,
  OPPORTUNITY_GROUP_PATCH_CACHE_KEY,
  applyCachedOpportunityGroupPatch,
  getCachedOpportunityGroupPatch,
  getCachedGroupName,
  setCachedGroupName,
  setCachedOpportunityGroupPatch,
};
