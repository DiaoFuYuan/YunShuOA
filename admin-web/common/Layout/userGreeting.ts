export function getGreetingByHour(hour: number): string {
  if (hour >= 5 && hour <= 7) {
    return "早上好！";
  }

   if (hour >= 8 && hour <= 10) {
    return "上午好！";
  }

  if (hour >= 11 && hour <= 13) {
    return "中午好！";
  }

  if (hour >= 14 && hour <= 17) {
    return "下午好！";
  }

  return "晚上好！";
}

export function getUserGreetingText(
  userName?: string | null,
  userLoading = false,
  hour = new Date().getHours(),
): string {
  if (userLoading && !userName) {
    return "正在同步用户信息";
  }

  // 这里统一做兜底文案，避免接口偶发缺少姓名时顶部区域出现空白。
  const displayName = userName?.trim() || "已登录用户";
  // 问候词本身已经自带感叹号，这里不再追加逗号，避免出现“下午好！，张三”。
  return `${getGreetingByHour(hour)}${displayName}`;
}
