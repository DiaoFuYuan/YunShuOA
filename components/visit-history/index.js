const { fetchPointVisitHistory } = require('../../utils/workOrder/visitHistory');

Component({
  properties: {
    taskId: {
      type: null,
      value: '',
    },
    pointId: {
      type: null,
      value: '',
    },
    variant: {
      type: String,
      value: 'timeline',
    },
  },

  data: {
    loading: false,
    errorMessage: '',
    items: [],
  },

  observers: {
    'taskId, pointId': function onVisitTargetChange() {
      if (this.attachedReady) this.loadHistory();
    },
  },

  lifetimes: {
    attached() {
      this.attachedReady = true;
      this.loadHistory();
    },
    detached() {
      this.attachedReady = false;
      this.loadToken = (this.loadToken || 0) + 1;
    },
  },

  methods: {
    async loadHistory() {
      const pointId = String(this.data.pointId || '').trim();
      const taskId = String(this.data.taskId || '').trim();
      const token = (this.loadToken || 0) + 1;
      this.loadToken = token;
      if (!pointId) {
        this.setData({ loading: false, errorMessage: '', items: [] });
        return;
      }

      this.setData({ loading: true, errorMessage: '', items: [] });
      try {
        const result = await fetchPointVisitHistory({ taskId, pointId });
        if (token !== this.loadToken) return;
        this.setData({ loading: false, errorMessage: '', items: result.items });
        this.triggerEvent('historyloaded', {
          taskId: result.taskId,
          pointId: result.pointId,
          latestNotAtHomeTime: result.latestNotAtHomeTime,
        });
      } catch (error) {
        if (token !== this.loadToken) return;
        this.setData({
          loading: false,
          errorMessage: error?.message || '历史触客记录加载失败',
          items: [],
        });
      }
    },

    retryLoad() {
      this.loadHistory();
    },
  },
});
