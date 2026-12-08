Component({
  properties: {
    value: {
      type: String,
      value: "",
    },
    placeholder: {
      type: String,
      value: "搜索",
    },
    showCancel: {
      type: Boolean,
      value: true,
    },
    center: {
      type: Boolean,
      value: true,
    },
  },

  data: {
    isFocused: false,
  },

  methods: {
    onChange(e) {
      const { value } = e.detail;
      this.triggerEvent("change", { value });
    },

    onFocus() {
      if (this.data.isFocused) return;
      this.setData({ isFocused: true });
    },

    onBlur() {
      if (!this.data.isFocused) return;
      this.setData({ isFocused: false });
    },

    onCancel() {
      this.triggerEvent("cancel");
    },
  },
});
