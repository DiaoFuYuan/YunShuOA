const JKY_BUSINESS_FIELDS = [
  { key: "g_zhuanxian", label: "集团专线" },
  { key: "zhuanxian_weishi", label: "专线卫士" },
  { key: "yidong_yun", label: "移动云" },
  { key: "dashuju_chanpin", label: "大数据产品" },
  { key: "yun_mas", label: "云MAS" },
  { key: "wulianwang_pb", label: "物联网PB" },
  { key: "qianliyan", label: "千里眼" },
  { key: "idc", label: "IDC" },
  { key: "g_5g_duomeiti", label: "5G多媒体" },
  { key: "g_5g_zhuanwang", label: "5G专网" },
  { key: "cmiot", label: "CMIoT" },
  { key: "e_qi_zhuanwang", label: "e企专网" },
  { key: "ict_5g", label: "ICT-5G" },
  { key: "ict_other", label: "ICT其他" },
  { key: "ict_yun", label: "ICT云" },
  { key: "idc_top55", label: "IDC Top55" },
  { key: "its", label: "ITS" },
  { key: "mas_other", label: "MAS其他" },
  { key: "volte_baomi", label: "VoLTE保密" },
  { key: "v_net", label: "V网" },
  { key: "duanhao_duancai", label: "短号短彩" },
  { key: "hangye_zhongduan", label: "行业终端" },
  { key: "he_duijiang", label: "和对讲" },
  { key: "he_jiaoyu", label: "和教育" },
  { key: "jituan_yinpin", label: "集团音频" },
  { key: "lei_hangye_yy", label: "类行业应用" },
  { key: "liangzi_tongxin", label: "量子通信" },
  { key: "liuliang_tongfu", label: "流量统付" },
  { key: "qiye_shipin", label: "企业视频" },
  { key: "qingchun_ka", label: "青春卡" },
  { key: "wangluo_jiasu", label: "网络加速" },
  { key: "xinchuang_yun", label: "信创云" },
  { key: "yidong_crm", label: "移动CRM" },
  { key: "yidong_bangong", label: "移动办公" },
  { key: "yun_bangong", label: "云办公" },
  { key: "yun_qixin", label: "云企信" },
  { key: "yun_shixun", label: "云视讯" },
  { key: "zhihui_aijia", label: "智慧爱家" },
  { key: "zhihui_shangwu", label: "智慧商务" },
];

function isFilledBusinessAmount(value) {
  if (value === null || value === undefined) return false;
  const text = String(value).trim();
  return Boolean(text) && text !== "0" && text !== "0.0" && text !== "0.00";
}

function buildLocalBusinessRows(row) {
  if (!row || typeof row !== "object") return [];
  return JKY_BUSINESS_FIELDS.map((field) => {
    const amount = row[field.key];
    if (!isFilledBusinessAmount(amount)) return null;
    return {
      label: field.label,
      value: field.label,
      amount: String(amount).trim(),
    };
  }).filter(Boolean);
}

function formatLocalBusinessTotal(rows) {
  const total = (rows || []).reduce((sum, item) => {
    const amount = Number(String(item?.amount || "0").replace(/,/g, ""));
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
  return total.toFixed(2);
}

function getLocalBusinessGroupName(row) {
  if (!row || typeof row !== "object") return "";
  return String(row.group_name || row.company_name || row.name || "").trim();
}

module.exports = {
  buildLocalBusinessRows,
  formatLocalBusinessTotal,
  getLocalBusinessGroupName,
};
