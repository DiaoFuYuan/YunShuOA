function text(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function displayValue(value) {
  if (value === 0) return '0';
  return text(value) || '-';
}

function formatTimeDisplay(value) {
  const source = text(value);
  return source ? source.replace('T', ' ').slice(0, 16) : '-';
}

function getFileName(filePath) {
  const source = text(filePath);
  return source ? source.split('/').pop() || source : '';
}

function isImageFile(filePath) {
  return /\.(jpe?g|png|gif|webp|bmp)(?:\?.*)?$/i.test(text(filePath));
}

function parseImagePaths(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  const source = text(value);
  if (!source) return [];
  try {
    const parsed = JSON.parse(source);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch (error) {
    return [];
  }
}

function field(label, value, wideLabel = false) {
  return { label, value: displayValue(value), wideLabel };
}

function getCkxsStatusClass(status) {
  const statusMap = {
    待处理: 'status-pending',
    待管理员审批: 'status-processing',
    已拒绝: 'status-rejected',
    重复拒绝: 'status-rejected',
    已通过: 'status-done',
    已蓄水: 'status-done',
  };
  return statusMap[text(status)] || 'status-done';
}

function getQjglStatusClass(status) {
  const statusMap = {
    待处理: 'status-pending',
    处理中: 'status-processing',
    已驳回: 'status-rejected',
    已拒绝: 'status-rejected',
    已完结: 'status-done',
    已弃降: 'status-done',
  };
  return statusMap[text(status)] || 'status-done';
}

function buildCkxsDetailViewModel(item = {}) {
  const source = item.rawRecord || {};
  const point = item.pointDetail || {};
  const workOrderStatus = text(source.work_order_status) || '已蓄水';
  const appImagesPath = text(source.app_imgs_path || source.app_video_path);
  const inquiryPath = text(source.inquiry_comparison_path);
  const customerIntention = text(source.new_customer_intent || source.customer_intention);
  const returnReason = text(source.return_reason ?? source.returnReason);
  const record = {
    ...source,
    app_imgs_path: appImagesPath,
    new_customer_intent: customerIntention,
    customer_intention: customerIntention,
    work_order_status: workOrderStatus,
    _statusClass: getCkxsStatusClass(workOrderStatus),
    _showReturnReason: workOrderStatus === '已拒绝' || workOrderStatus === '重复拒绝',
    _returnReasonDisplay: returnReason || '暂无原因',
    _createTimeDisplay: formatTimeDisplay(source.create_time),
    _updateTimeDisplay: formatTimeDisplay(source.update_time),
    _nextAppointmentDisplay: formatTimeDisplay(source.next_appointment_time),
    _appImgFileName: getFileName(appImagesPath),
    _inquiryFileName: getFileName(inquiryPath),
    _inquiryIsImage: isImageFile(inquiryPath),
  };
  const wifiInfo = {
    wifiOperator: displayValue(point.wifi_operator ?? point.wifiOperator),
    longitude: displayValue(point.longitude ?? point.lng ?? point.lon),
    latitude: displayValue(point.latitude ?? point.lat),
    gridId: displayValue(point.grid_id ?? point.gridId),
    microGridId: displayValue(point.micro_grid_id ?? point.microGridId),
    connectedDevices: displayValue(point.connected_devices ?? point.connectedDevices),
    concentrationPeriod: displayValue(
      point.concentration_period ?? point.concentrationPeriod,
    ),
  };

  return {
    record,
    wifiInfo,
    sections: [
      {
        key: 'contact',
        title: '',
        fields: [
          field('关键人姓名', record.contact_name),
          field('关键人手机号', record.contact_phone),
          field('关键人住址', record.contact_address),
          field('单元门牌号', record.unit_door_number),
        ],
      },
      {
        key: 'point',
        title: '关联WiFi信息',
        fields: [
          field('WIFI运营商', wifiInfo.wifiOperator, true),
          field('WiFi设备经度', wifiInfo.longitude, true),
          field('WiFi设备纬度', wifiInfo.latitude, true),
          field('所属自然村CH端质差分析', wifiInfo.gridId, true),
          field('WIFI设备覆盖分析', wifiInfo.microGridId, true),
          field('连接手机数', wifiInfo.connectedDevices, true),
          field('用户集中时段', wifiInfo.concentrationPeriod, true),
        ],
      },
      {
        key: 'business',
        title: '蓄水信息',
        fields: [
          field('号码归属', record.number_attribution),
          field('套餐档次', record.package_tier),
          field(
            '实际消费',
            record.actual_consumption === undefined || record.actual_consumption === null
              ? '-'
              : `¥${record.actual_consumption}`,
          ),
          field('宽带成员数', record.broadband_member_count),
          field('预约下次办理', formatTimeDisplay(record.next_appointment_time)),
          field('备注预约套餐', record.appointment_package_remark),
          field('客户意向', record.new_customer_intent),
          field('补充信息', record.supplementary_info),
        ],
      },
      {
        key: 'submitter',
        title: '提交信息',
        fields: [
          field('提交人', record.submitter_name),
          field('提交人手机号', record.submitter_phone),
          field('创建时间', formatTimeDisplay(record.create_time)),
          field('更新时间', formatTimeDisplay(record.update_time)),
        ],
      },
    ],
  };
}

function buildQjglDetailViewModel(item = {}) {
  const source = item.rawRecord || {};
  const point = item.pointDetail || {};
  const workOrderStatus = text(source.work_order_status) || '已弃降';
  const customerIntention = text(source.customer_intention || source.new_customer_intent);
  const returnReason = text(source.return_reason ?? source.returnReason);
  const showReturnReason = workOrderStatus === '已拒绝' || workOrderStatus === '已驳回';
  const record = {
    ...source,
    customer_intention: customerIntention,
    new_customer_intent: customerIntention,
    work_order_status: workOrderStatus,
    statusClass: getQjglStatusClass(workOrderStatus),
    _showReturnReason: showReturnReason,
    _returnReasonDisplay: returnReason || '暂无原因',
    createTimeDisplay: formatTimeDisplay(source.create_time),
    updateTimeDisplay: formatTimeDisplay(source.update_time),
    imagePaths: parseImagePaths(source.image_paths),
    imageItems: [],
    videoPath: text(source.video_path),
    videoLocalPath: '',
  };
  const pointInfo = {
    wifiOperator: displayValue(point.wifi_operator ?? point.wifiOperator),
    longitude: displayValue(point.longitude ?? point.lng ?? point.lon),
    latitude: displayValue(point.latitude ?? point.lat),
    gridId: displayValue(point.grid_id ?? point.gridId),
    microGridId: displayValue(point.micro_grid_id ?? point.microGridId),
    connectedDevices: displayValue(point.connected_devices ?? point.connectedDevices),
    concentrationPeriod: displayValue(
      point.concentration_period ?? point.concentrationPeriod,
    ),
  };

  return {
    record,
    pointInfo,
    sections: [
      {
        key: 'number',
        title: '号码信息',
        fields: [
          field('本网号码', record.local_number),
          field('异网号码', record.remote_number),
          field('异网归属', record.remote_attribution),
        ],
      },
      {
        key: 'customer',
        title: '客户信息',
        fields: [
          field('办理主体', record.handling_entity),
          field('客户姓名', record.customer_name),
          field('身份证号', record.id_number),
          field('住址', record.address),
          field('性别', record.gender),
          field('民族', record.ethnicity),
          field('客户意向', record.customer_intention),
        ],
      },
      {
        key: 'point',
        title: '关联点位信息',
        fields: [
          field('WIFI运营商', pointInfo.wifiOperator, true),
          field('WiFi设备经度', pointInfo.longitude, true),
          field('WiFi设备纬度', pointInfo.latitude, true),
          field('所属自然村CH端质差分析', pointInfo.gridId, true),
          field('WIFI设备覆盖分析', pointInfo.microGridId, true),
          field('连接手机数', pointInfo.connectedDevices, true),
          field('用户集中时段', pointInfo.concentrationPeriod, true),
        ],
      },
      {
        key: 'supplementary',
        title: '补充信息',
        fields: [field('补充信息', record.supplementary_info)],
      },
      {
        key: 'submitter',
        title: '提交信息',
        fields: [
          field('提交人', record.submitter_name),
          field('提交人手机号', record.submitter_phone),
          field('创建时间', record.createTimeDisplay),
          field('更新时间', record.updateTimeDisplay),
        ],
      },
    ],
  };
}

module.exports = {
  buildCkxsDetailViewModel,
  buildQjglDetailViewModel,
  isImageFile,
};
