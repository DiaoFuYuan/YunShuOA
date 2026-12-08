const {
  buildCkxsDetailViewModel,
  isImageFile,
} = require('../../../../utils/workOrder/opportunityDetail');

const DETAIL_FIELDS = [
  { key: 'id', label: '工单编号' },
  { key: 'work_order_status', label: '工单状态' },
  { key: 'contact_name', label: '关键人姓名' },
  { key: 'contact_phone', label: '关键人手机号' },
  { key: 'contact_address', label: '关键人住址', full: true },
  { key: 'number_attribution', label: '号码归属' },
  { key: 'package_tier', label: '套餐档次' },
  { key: 'broadband_member_count', label: '宽带成员数' },
  { key: 'next_appointment_time', label: '预约下次办理', full: true },
  { key: 'customer_intention', label: '客户意向', full: true },
  { key: 'submitter_phone', label: '填报人手机号' },
  { key: 'create_time', label: '创建时间' },
  { key: 'update_time', label: '更新时间' },
  { key: 'return_reason', label: '被拒绝原因', full: true },
];

module.exports = {
  key: 'water-storage',
  title: '已蓄水',
  listTitle: '已蓄水工单',
  endpoint: '/sc_ckxs/',
  detailFields: DETAIL_FIELDS,
  statusClass: 'reserved',
  buildDetailViewModel: buildCkxsDetailViewModel,
  isImageFile,
  getDetailUrl(recordId) {
    return `/sc_ckxs/${encodeURIComponent(String(recordId))}`;
  },
};
