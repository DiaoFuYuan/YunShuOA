function navigationOwner(user) {
  if (!user) return "";
  const id = Number(user.id ?? user.user_id ?? user.userId);
  if (Number.isInteger(id) && id > 0) return `id:${id}`;
  const phone = String(user.phonenumber || user.phone || user.phoneNumber || user.mobile || user.mobile_phone || "").trim();
  if (phone) return `phone:${phone}`;
  const accounts = [user.login_no, user.loginNo, user.username, user.user_name, user.userName, user.account, user.login_name]
    .map(value => String(value || "").trim().toLowerCase()).filter(Boolean).sort();
  return accounts.length ? `account:${accounts[0]}` : "";
}

function parseNavigationTarget(options) {
  // H5 使用 URLSearchParams 编码；小程序路由参数需要在接收端解码一次。
  // 用 owner 的固定前缀识别编码态，避免再次解码已解码名称中的 % 或 +。
  if (options && /^(id|phone|account)%3a/i.test(String(options.owner || ""))) {
    try {
      options = Object.fromEntries(Object.entries(options).map(([key, value]) =>
        [key, decodeURIComponent(String(value).replace(/\+/g, " "))]));
    } catch (_) { throw new Error("导航参数无效，请返回地图重新选择"); }
  }
  if (!options || !String(options.longitude || "").trim() || !String(options.latitude || "").trim()) throw new Error("缺少点位坐标，请返回地图重新选择");
  const longitude = Number(options.longitude);
  const latitude = Number(options.latitude);
  const owner = String(options.owner || "").trim();
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90
    || !owner || owner.length > 160 || !["walking", "driving"].includes(options.mode)) throw new Error("导航参数无效，请返回地图重新选择");
  return { longitude, latitude, owner, name: String(options.name || "任务点位").slice(0, 80), mode: options.mode };
}

module.exports = { navigationOwner, parseNavigationTarget };
