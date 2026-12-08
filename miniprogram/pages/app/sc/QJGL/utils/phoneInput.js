const { checkPhoneDuplicate, isCompleteMobile } = require("../../../../../utils/workOrder/phoneDuplicateCheck");

module.exports = {
  onInputChange(e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    const value = e.detail.value;
    const previous = this.data.formData[key];
    this.setData({ [`formData.${key}`]: value });
    if (key === "local_number" || key === "remote_number") {
      this.schedulePhoneDuplicateCheck(key, value);
      const otherKey = key === "local_number" ? "remote_number" : "local_number";
      const otherValue = this.data.formData[otherKey];
      if (isCompleteMobile(otherValue) && otherValue === previous && previous !== value) {
        this.schedulePhoneDuplicateCheck(otherKey, otherValue);
      }
    }
  },

  async schedulePhoneDuplicateCheck(key, value) {
    const phone = String(value || "").trim();
    const isLocalNumber = key === "local_number";
    const checkingKey = isLocalNumber ? "localNumberChecking" : "remoteNumberChecking";
    const duplicateKey = isLocalNumber ? "localNumberDuplicate" : "remoteNumberDuplicate";
    this.phoneCheckTokens = this.phoneCheckTokens || {};
    const token = (this.phoneCheckTokens[key] || 0) + 1;
    this.phoneCheckTokens[key] = token;

    if (!isCompleteMobile(phone) || (this.data.returnedEditor && phone === this.data.detailRecord?.[key])) {
      this.setData({ [checkingKey]: false, [duplicateKey]: false });
      return;
    }

    const otherKey = isLocalNumber ? "remote_number" : "local_number";
    if (phone === String(this.data.formData[otherKey] || "").trim()) {
      this.setData({ [checkingKey]: false, [duplicateKey]: true });
      wx.showToast({ title: "本网号码和异网号码不能相同", icon: "none" });
      return;
    }

    this.setData({ [checkingKey]: true, [duplicateKey]: false });
    try {
      const result = await checkPhoneDuplicate(phone, { endpoint: "/sc_qjgl/" });
      if (
        token !== this.phoneCheckTokens[key] ||
        String(this.data.formData[key] || "").trim() !== phone
      ) return;
      this.setData({ [checkingKey]: false, [duplicateKey]: result.duplicate });
      if (result.duplicate) {
        wx.showToast({ title: "该号码已存在", icon: "none" });
      }
    } catch (error) {
      if (token !== this.phoneCheckTokens[key]) return;
      this.setData({ [checkingKey]: false, [duplicateKey]: false });
      wx.showToast({ title: "号码查重失败，提交时将重试", icon: "none" });
      console.warn(`[QJGL] ${key} 自动查重失败:`, error);
    }
  },
};
