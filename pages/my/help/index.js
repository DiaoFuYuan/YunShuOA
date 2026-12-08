const themeBehavior = require('../../../utils/ui/themeBehavior');

const tabs = [
  { key: 'support', title: 'DICT支撑', icon: 'task' },
  { key: 'visual', title: '数据可视化', icon: 'chart-bar' },
  { key: 'more', title: '更多', icon: 'ellipsis' },
];

const sectionsByTab = {
  support: [
    {
      key: 'collector-flow',
      title: '集客同事操作流程',
      icon: 'user-circle-filled',
      steps: [
        {
          label: '第一步',
          desc: '输入账号登录 app，进入首页后，点击底部栏“应用”按钮，定位至“DICT支撑”模块，进行DICT支撑需求填报。',
        },
        {
          label: '第二步',
          desc: '客户经理根据客户需求，填写需求详情、客户信息等，其他内容会自动填充。',
        },
        {
          label: '第三步',
          desc: '客户经理填写完需求后，点击提交申请按钮，等待云网支撑中心（云网专岗人员）接单。',
        },
      ],
    },
    {
      key: 'cloud-flow',
      title: '云网专岗同事操作流程',
      icon: 'cloud-filled',
      steps: [
        {
          label: '第一步',
          desc: '云网专岗同事登录 app，进入首页后，点击底部栏“应用”按钮，定位至“DICT 支撑接单广场”模块。',
        },
        {
          label: '第二步',
          desc: '进入接单广场，查看待处理的集客支撑需求，或查看自己接单/闭环情况。',
        },
        {
          label: '第三步',
          desc: '点击查看详情，根据自身情况填写支撑信息，并进行接单。',
        },
        {
          label: '第四步',
          desc: '接单后后台进入闭环校验状态，完成支撑工作后提交工单闭环。',
        },
      ],
    },
  ],
  visual: [
    {
      key: 'visual-flow',
      title: 'DICT 数据可视化流程查看',
      icon: 'chart-bar-filled',
      steps: [
        {
          label: '第一步',
          desc: '登录 app 后，点击“DICT 数据可视化”模块，实时查看全量 DICT 支撑数据的分布及处理情况，包括需求数量、接单数量、完成数量等。',
        },
        {
          label: '第二步',
          desc: '通过大屏可以直观查看各项关键指标，包括各部门接单率、完成率、需求数量等，辅助进行决策分析。',
        },
      ],
    },
  ],
  more: [],
};

const placeholdersByTab = {
  support: ['新增：DICT 支撑操作说明（占位）', '新增：异常场景处理说明（占位）'],
  visual: ['新增：指标口径说明（占位）', '新增：筛选/导出说明（占位）'],
  more: ['新增：其他模块操作说明（占位）', '新增：常见问题与排障（占位）'],
};

function normalizeText(value) {
  return String(value || '').trim();
}

Page({
  behaviors: [themeBehavior],
  data: {
    tabs,
    activeTab: 'support',
    activeSections: [],
    activePlaceholders: [],
  },

  onLoad() {
    this.syncTabContent(this.data.activeTab);
  },

  onShow() {
    const darkMode = wx.getStorageSync('darkMode') || false;
    if (darkMode) {
      wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: '#1C1C1E' });
    } else {
      wx.setNavigationBarColor({ frontColor: '#000000', backgroundColor: '#F2F2F7' });
    }
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/my/index' });
  },

  onTabTap(e) {
    const key = normalizeText(e.currentTarget?.dataset?.key);
    if (!key || key === this.data.activeTab) return;
    this.syncTabContent(key);
  },

  syncTabContent(key) {
    const nextKey = normalizeText(key) || 'support';
    const activeSections = sectionsByTab[nextKey] || [];
    const activePlaceholders = placeholdersByTab[nextKey] || [];
    this.setData({ activeTab: nextKey, activeSections, activePlaceholders });
  },

  contactSupport() {
    wx.showToast({ title: '请联系管理员', icon: 'none' });
  }
});
