export function validateChangePassword(password: string, confirmPassword: string): string | null {
  const normalizedPassword = password.trim();
  const normalizedConfirmPassword = confirmPassword.trim();

  if (!normalizedPassword) {
    return "请输入新密码";
  }

  if (normalizedPassword.length < 6) {
    return "新密码至少需要 6 位";
  }

  if (!normalizedConfirmPassword) {
    return "请再次输入确认密码";
  }

  if (normalizedPassword !== normalizedConfirmPassword) {
    return "两次输入的密码不一致";
  }

  return null;
}
