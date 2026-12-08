const MIN_PASSWORD_LENGTH = 6;

function getChangePasswordError(form = {}) {
  const oldPassword = String(form.oldPassword || "");
  const newPassword = String(form.newPassword || "");
  const confirmPassword = String(form.confirmPassword || "");

  if (!oldPassword) return "请输入原密码";
  if (!newPassword) return "请输入新密码";
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `新密码至少${MIN_PASSWORD_LENGTH}位`;
  }
  if (newPassword !== confirmPassword) return "两次新密码不一致";
  if (oldPassword === newPassword) return "新密码不能与原密码相同";
  return "";
}

function buildChangePasswordPayload(form = {}) {
  return {
    old_password: String(form.oldPassword || ""),
    new_password: String(form.newPassword || ""),
  };
}

function getServerMessage(data) {
  if (!data) return "";
  if (typeof data === "string") return data.trim();

  const message = data.message ?? data.detail ?? data.msg ?? data.error ?? "";
  if (typeof message === "string") return message.trim();
  if (Array.isArray(message)) {
    return message
      .map((item) => {
        if (typeof item === "string") return item;
        return String(item?.msg || item?.message || "");
      })
      .filter(Boolean)
      .join("；");
  }
  return String(message || "").trim();
}

function mapChangePasswordMessage(message, statusCode = 0) {
  const text = String(message || "").trim();
  const normalized = text.toLowerCase();

  if (!text && statusCode === 401) return "原密码错误";
  if (
    /password updated successfully/i.test(text) ||
    text.includes("密码修改成功") ||
    text.includes("密码更新成功")
  ) {
    return "密码修改成功";
  }
  if (
    normalized.includes("old password") ||
    normalized.includes("incorrect") ||
    text.includes("原密码错误") ||
    text.includes("旧密码错误")
  ) {
    return "原密码错误";
  }
  if (
    (normalized.includes("new password") && normalized.includes("same")) ||
    text.includes("新密码不能与原密码相同") ||
    text.includes("新旧密码不能相同")
  ) {
    return "新密码不能与原密码相同";
  }
  if (
    (normalized.includes("new password") &&
      /short|length|at least/.test(normalized)) ||
    text.includes("密码长度")
  ) {
    return "新密码长度不符合要求";
  }
  if (statusCode === 401) return "原密码错误";
  return text;
}

function isChangePasswordSuccess(response = {}) {
  const statusCode = Number(response.statusCode || 0);
  if (statusCode < 200 || statusCode >= 300) return false;
  return response.data?.success !== false;
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  getChangePasswordError,
  buildChangePasswordPayload,
  getServerMessage,
  mapChangePasswordMessage,
  isChangePasswordSuccess,
};
