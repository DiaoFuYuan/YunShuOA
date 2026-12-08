Component({
  properties: {
    list: {
      type: Array,
      value: [],
    },
  },

  methods: {
    onCardTap(e) {
      const item = e.currentTarget.dataset.item;
      this.triggerEvent("cardtap", { item });
    },
  },
});
