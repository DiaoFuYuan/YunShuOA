function normalizeOwnerValue(value) {
  return String(value ?? "").trim();
}

function getCurrentUserPhone(userInfo = {}) {
  return normalizeOwnerValue(
    userInfo.phonenumber ||
      userInfo.phone ||
      userInfo.phoneNumber ||
      userInfo.mobile ||
      userInfo.mobile_phone,
  );
}

function getCurrentUserName(userInfo = {}) {
  return normalizeOwnerValue(
    userInfo.real_name ||
      userInfo.realName ||
      userInfo.name ||
      userInfo.nick_name ||
      userInfo.nickname ||
      userInfo.user_name ||
      userInfo.username,
  );
}

function getRecordSubmitterPhone(record = {}) {
  return normalizeOwnerValue(
    record.submitter_phone ||
      record.submitterPhone ||
      record.created_by_phone ||
      record.createdByPhone ||
      record.creator_phone ||
      record.creatorPhone,
  );
}

function isRecordCreatedByUser(record, userInfo) {
  const currentUserPhone = getCurrentUserPhone(userInfo);
  const submitterPhone = getRecordSubmitterPhone(record);
  return Boolean(currentUserPhone && submitterPhone && currentUserPhone === submitterPhone);
}

function filterRecordsCreatedByUser(records, userInfo) {
  if (!Array.isArray(records)) return [];
  return records.filter((record) => isRecordCreatedByUser(record, userInfo));
}

function buildSubmitterPayload(userInfo = {}, fallbackPhone = "", fallbackName = "") {
  return {
    submitter_phone: getCurrentUserPhone(userInfo) || normalizeOwnerValue(fallbackPhone),
    submitter_name: getCurrentUserName(userInfo) || normalizeOwnerValue(fallbackName),
  };
}

module.exports = {
  buildSubmitterPayload,
  filterRecordsCreatedByUser,
  getCurrentUserName,
  getCurrentUserPhone,
  getRecordSubmitterPhone,
  isRecordCreatedByUser,
};
