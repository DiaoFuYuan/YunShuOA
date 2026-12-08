Component({
  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '选择' },
    options: { type: Array, value: [] },
    current: { type: String, value: '' }
  },

  methods: {
    onPick(e) {
      const { value, label } = e.currentTarget.dataset
      this.triggerEvent('pick', { value, label })
    },

    onClose() {
      this.triggerEvent('close')
    },

    noop() {}
  }
})
