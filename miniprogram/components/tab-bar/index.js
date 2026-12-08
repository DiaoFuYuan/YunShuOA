const themeBehavior = require("../../utils/ui/themeBehavior");

Component({
  behaviors: [themeBehavior],
  properties: {
    value: {
      type: String,
      value: "",
    },
  },
  methods: {
    handleChange(e) {
      const { value } = e.detail || {};
      if (!value) return;

      this.triggerEvent("change", { value });
      wx.switchTab({ url: `/pages/${value}/index` });
    },
  },
});
