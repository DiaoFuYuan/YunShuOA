const auth = require("../../utils/session/auth");
const { request } = require("../../utils/network/request");
const {
  buildChangePasswordPayload,
  getChangePasswordError,
  getServerMessage,
  isChangePasswordSuccess,
  mapChangePasswordMessage,
} = require("../../utils/session/changePassword");

const EMPTY_FORM = {
  oldPassword: "",
  newPassword: "",
  confirmPassword: "",
};

const HIDDEN_PASSWORDS = {
  oldPassword: false,
  newPassword: false,
  confirmPassword: false,
};

const THEME_TOKENS = {
  blue: "#007aff",
  green: "#19be6b",
  red: "#ff3b30",
  orange: "#ff9500",
  purple: "#7000ff",
  dark: "#333333",
};

function getCurrentThemeColor() {
  const app = getApp?.();
  const theme = app?.globalData?.theme || "blue";
  return THEME_TOKENS[theme] || THEME_TOKENS.blue;
}

Component({
  data: {
    visible: false,
    passwordForm: { ...EMPTY_FORM },
    passwordVisible: { ...HIDDEN_PASSWORDS },
    focusedField: "",
    formError: "",
    passwordSubmitting: false,
    themeColor: THEME_TOKENS.blue,
  },

  methods: {
    open() {
      if (!auth.ensureLogin()) return;
      const themeColor = getCurrentThemeColor();
      this.setData({
        visible: true,
        passwordForm: { ...EMPTY_FORM },
        passwordVisible: { ...HIDDEN_PASSWORDS },
        focusedField: "",
        formError: "",
        passwordSubmitting: false,
        themeColor,
      });
    },

    close() {
      if (this.data.passwordSubmitting) return;
      this.setData({
        visible: false,
        passwordForm: { ...EMPTY_FORM },
        passwordVisible: { ...HIDDEN_PASSWORDS },
        focusedField: "",
        formError: "",
      });
    },

    onVisibleChange(e) {
      if (e.detail?.visible) {
        this.setData({ visible: true });
        return;
      }
      this.close();
    },

    onPasswordInput(e) {
      const field = e.currentTarget.dataset.field;
      if (!field) return;
      const value = e.detail?.value ?? "";
      this.setData({
        [`passwordForm.${field}`]: value,
        formError: "",
      });
    },

    onPasswordFocus(e) {
      const field = e.currentTarget.dataset.field;
      if (!field) return;
      this.setData({ focusedField: field });
    },

    onPasswordBlur() {
      this.setData({ focusedField: "" });
    },

    togglePasswordVisible(e) {
      const field = e.currentTarget.dataset.field;
      if (!field) return;
      this.setData({
        [`passwordVisible.${field}`]: !this.data.passwordVisible[field],
      });
    },

    async submitPasswordChange() {
      if (this.data.passwordSubmitting || !auth.ensureLogin()) return;

      const formError = getChangePasswordError(this.data.passwordForm);
      if (formError) {
        this.setData({ formError });
        wx.showToast({ title: formError, icon: "none" });
        return;
      }

      this.setData({ passwordSubmitting: true, formError: "" });
      try {
        const res = await request({
          url: "/auth/change-password",
          method: "POST",
          data: buildChangePasswordPayload(this.data.passwordForm),
        });

        const serverMessage = getServerMessage(res.data);
        if (!isChangePasswordSuccess(res)) {
          const message =
            mapChangePasswordMessage(serverMessage, res.statusCode) ||
            "密码修改失败";
          this.setData({ formError: message });
          wx.showToast({ title: message, icon: "none" });
          return;
        }

        this.setData({ visible: false });
        await wx.showModal({
          title: "修改成功",
          content: "密码已更新，请使用新密码重新登录。",
          showCancel: false,
          confirmText: "重新登录",
        });
        await auth.logout();
        wx.reLaunch({ url: "/pages/login/index" });
      } catch (err) {
        const message =
          mapChangePasswordMessage(
            getServerMessage(err?.data),
            err?.statusCode,
          ) || "网络请求失败，请稍后重试";
        this.setData({ formError: message });
        wx.showToast({ title: message, icon: "none" });
      } finally {
        this.setData({ passwordSubmitting: false });
      }
    },
  },
});
