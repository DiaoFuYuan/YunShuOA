Component({
  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '提交成功' },
    subtitle: { type: String, value: '回执编号' },
    receiptNo: { type: String, value: '' },
    time: { type: String, value: '' },
    primaryText: { type: String, value: '继续填报' },
    secondaryText: { type: String, value: '返回' }
  },

  methods: {
    onPrimary() {
      this.triggerEvent('primary')
    },

    onSecondary() {
      this.triggerEvent('secondary')
    }
  }
})
