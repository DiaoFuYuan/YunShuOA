const { request } = require("../network/request");

function isReturned(record = {}) {
  const status = record.work_order_status ?? record.workOrderStatus ?? record.status ?? record.audit_status ?? record.auditStatus;
  return /拒绝|驳回|退回/.test(status || "");
}

async function readRecord(type, id) {
  const response = await request({ url: `/sc_${type}/${encodeURIComponent(id)}`, method: "GET" });
  const record = response.data?.data ?? response.data;
  if (response.statusCode !== 200 || String(record?.id) !== String(id)) {
    throw new Error("无法读取原工单，请刷新后重试");
  }
  return record;
}

async function confirmSubmitted(type, id, response) {
  let record = response.data?.data ?? response.data;
  if (String(record?.id) !== String(id) || !record.work_order_status || isReturned(record)) {
    record = await readRecord(type, id);
  }
  if (!record.work_order_status || isReturned(record)) {
    throw new Error("原工单尚未进入审核，请刷新后核实");
  }
  return record;
}

module.exports = { isReturned, readRecord, confirmSubmitted };
