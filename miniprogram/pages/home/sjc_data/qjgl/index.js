const {
  buildQjglDetailViewModel,
} = require('../../../../utils/workOrder/opportunityDetail');

const DETAIL_FIELDS = [
  { key: 'id', label: '工单编号' },
  { key: 'work_order_status', label: '工单状态' },
  { key: 'customer_name', label: '客户姓名' },
  { key: 'local_number', label: '本网号码' },
  { key: 'remote_number', label: '异网号码' },
  { key: 'remote_attribution', label: '异网归属' },
  { key: 'handling_entity', label: '办理主体' },
  { key: 'id_number', label: '身份证号', full: true },
  { key: 'address', label: '住址', full: true },
  { key: 'gender', label: '性别' },
  { key: 'customer_intention', label: '客户意向', full: true },
  { key: 'submitter_phone', label: '填报人手机号' },
  { key: 'create_time', label: '创建时间' },
  { key: 'update_time', label: '更新时间' },
  { key: 'return_reason', label: '被拒绝原因', full: true },
];

module.exports = {
  key: 'discard-drop',
  title: '已弃降',
  listTitle: '已弃降工单',
  endpoint: '/sc_qjgl/',
  detailFields: DETAIL_FIELDS,
  statusClass: 'discarded',
  buildDetailViewModel: buildQjglDetailViewModel,
  getDetailUrl(recordId) {
    return `/sc_qjgl/${encodeURIComponent(String(recordId))}`;
  },
};
