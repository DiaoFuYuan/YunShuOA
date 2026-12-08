const auth = require('../../utils/session/auth');
const { request, getBaseUrl, buildUrl } = require('../../utils/network/request');
const { formatChinaDateTime } = require('../../utils/format/dateTime');
const themeBehavior = require('../../utils/ui/themeBehavior');
const {
  getWifiTaskTabKey,
  parsePointCoords,
  taskMatchesCurrentUser,
} = require('../workorder/wifiTasks');

const SESSION_CACHE_KEY = 'chat:sessions:cache';

const CHAT_API = {
  listSessions: '/chat/sessions',
  deleteSession: (sessionId) => `/chat/sessions/${sessionId}`,
  wsPath: '/ws/chat',
};

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeMessagePreview(value) {
  if (!value) return '';
  if (typeof value === 'string') return normalizeText(value);
  if (typeof value === 'object') {
    return normalizeText(
      value.content ||
        value.text ||
        value.body ||
        value.message ||
        value.preview ||
        value.last_message ||
        value.lastMessage ||
        value.last_content ||
        value.lastContent ||
        '',
    );
  }
  return normalizeText(value);
}

function pickTimeValue(item) {
  if (!item || typeof item !== 'object') return '';

  return (
    item.updated_at ||
    item.updatedAt ||
    item.last_message_time ||
    item.lastMessageTime ||
    item.last_time ||
    item.lastTime ||
    item.created_at ||
    item.createdAt ||
    item.time ||
    item.timestamp ||
    item.last_message?.created_at ||
    item.last_message?.createdAt ||
    item.last_message?.time ||
    item.last_message?.timestamp ||
    item.lastMessage?.created_at ||
    item.lastMessage?.createdAt ||
    item.lastMessage?.time ||
    item.lastMessage?.timestamp ||
    ''
  );
}

function resolveId(value) {
  const v = value === 0 ? '0' : value;
  return normalizeText(v);
}

function extractList(data) {
  if (!data) return [];
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data.list)) return data.list;
  if (Array.isArray(data.data)) return data.data;
  if (Array.isArray(data)) return data;
  return [];
}

function toTimestampMs(val) {
  if (val === null || val === undefined) return 0;
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const raw = normalizeText(val);
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) {
    let ts = parseInt(raw, 10);
    if (raw.length === 10) ts *= 1000;
    return Number.isFinite(ts) ? ts : 0;
  }
  const ms = new Date(raw.replace(/-/g, '/')).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function loadCachedConversations() {
  try {
    const cached = wx.getStorageSync(SESSION_CACHE_KEY);
    if (!Array.isArray(cached)) return [];
    return cached.filter((c) => c && c.id);
  } catch (e) {
    String(e);
    return [];
  }
}

function saveCachedConversations(list) {
  try {
    wx.setStorageSync(SESSION_CACHE_KEY, Array.isArray(list) ? list : []);
  } catch (e) {
    String(e);
  }
}

function buildWsUrl(token) {
  const baseUrl = getBaseUrl();
  const origin = baseUrl.replace(/\/api\/?$/i, '');
  const wsOrigin = origin.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const safeToken = encodeURIComponent(normalizeText(token));
  return `${wsOrigin}${CHAT_API.wsPath}?token=${safeToken}`;
}

function normalizeConversation(raw) {
  const item = raw || {};
  const currentUserId = resolveId(auth.getUserInfo()?.id);
  const peer =
    item.peer ||
    item.target ||
    item.user ||
    item.other ||
    item.other_user ||
    item.to_user ||
    item.toUser ||
    item.from_user ||
    item.fromUser ||
    item.from ||
    item.sender ||
    item.sender_user ||
    item.senderUser ||
    item.receiver ||
    item.receiver_user ||
    item.receiverUser ||
    item.user1 ||
    item.user2 ||
    {};
  const sessionId = resolveId(item.session_id) || resolveId(item.sessionId) || resolveId(item.id);
  const lastMessage =
    normalizeMessagePreview(item.last_message) ||
    normalizeMessagePreview(item.lastMessage) ||
    normalizeMessagePreview(item.last_content) ||
    normalizeMessagePreview(item.lastContent) ||
    normalizeMessagePreview(item.preview) ||
    normalizeMessagePreview(item.message) ||
    normalizeMessagePreview(item.msg) ||
    normalizeMessagePreview(item.last_msg) ||
    normalizeMessagePreview(item.lastMsg) ||
    normalizeMessagePreview(item.latest_message) ||
    normalizeMessagePreview(item.latestMessage) ||
    '';
  const unreadCount = Number(item.unread_count || item.unreadCount || item.unread || 0) || 0;
  const peerId =
    resolveId(item.peer_id) ||
    resolveId(item.peerId) ||
    resolveId(peer.id) ||
    resolveId(peer.user_id) ||
    resolveId(peer.userId) ||
    (() => {
      const u1 = resolveId(item.user1_id || item.user1Id);
      const u2 = resolveId(item.user2_id || item.user2Id);
      if (currentUserId && u1 && u2) {
        if (String(u1) === String(currentUserId)) return u2;
        if (String(u2) === String(currentUserId)) return u1;
      }
      return '';
    })();
  const timeValue = pickTimeValue(item);
  return {
    id: sessionId,
    peerId,
    lastMessage,
    unreadCount,
    sortTimeMs: toTimestampMs(timeValue),
  };
}

function mergeConversations(list) {
  const map = new Map();
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (item && item.id) {
      const key = item.peerId
        ? `peer:${String(item.peerId)}`
        : `id:${String(item.id)}`;
      const prev = map.get(key);
      if (!prev) {
        map.set(key, item);
      } else {
        const nextUnread =
          (Number(prev.unreadCount) || 0) + (Number(item.unreadCount) || 0);
        const prevTime = Number(prev.sortTimeMs) || 0;
        const nextTime = Number(item.sortTimeMs) || 0;
        const useItem = nextTime >= prevTime;

        map.set(key, {
          ...prev,
          ...(useItem ? item : {}),
          id: useItem ? item.id : prev.id,
          peerId: prev.peerId || item.peerId,
          lastMessage:
            (useItem ? item.lastMessage : prev.lastMessage) || prev.lastMessage,
          sortTimeMs: useItem ? nextTime : prevTime,
          unreadCount: nextUnread,
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => (b.sortTimeMs || 0) - (a.sortTimeMs || 0));
}

function decodeSocketData(data) {
  if (typeof data === 'string') return data;
  if (typeof TextDecoder !== 'undefined') {
    try {
      const decoder = new TextDecoder('utf-8');
      const text = decoder.decode(data);
      if (text) return text;
    } catch (e) {
      String(e);
    }
  }
  try {
    const unit8Arr =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer || data);
    let encodedString = '';
    for (let i = 0; i < unit8Arr.length; i += 1) {
      encodedString += String.fromCharCode(unit8Arr[i]);
    }
    return decodeURIComponent(escape(encodedString));
  } catch (e) {
    return '';
  }
}

function resolveAvatar(user) {
  const defaultMan = buildUrl('/data/avator/man.jpeg');
  const defaultWoman = buildUrl('/data/avator/woman.png');

  if (!user) return defaultMan;

  const nested = user.profile || user.user || user.data || {};
  const candidate =
    user.avatar ||
    user.avator ||
    user.avatar_url ||
    user.avator_url ||
    user.avatarUrl ||
    user.avatorUrl ||
    user.avatarURL ||
    user.avatorURL ||
    user.headimgurl ||
    user.headImgUrl ||
    user.portrait ||
    user.photo ||
    user.image ||
    user.img ||
    user.icon ||
    user.face ||
    nested.avatar ||
    nested.avator ||
    nested.avatar_url ||
    nested.avator_url ||
    nested.avatarUrl ||
    nested.avatorUrl ||
    nested.avatarURL ||
    nested.avatorURL ||
    nested.headimgurl ||
    nested.headImgUrl ||
    nested.portrait ||
    nested.photo ||
    nested.image ||
    nested.img ||
    nested.icon ||
    nested.face ||
    '';

  let avatar = '';
  if (candidate && typeof candidate === 'object' && candidate.url) {
    avatar = String(candidate.url || '').trim();
  } else {
    avatar = String(candidate || '').trim();
  }

  if (avatar && avatar !== 'null' && avatar !== 'undefined') {
    if (/^data:image\//i.test(avatar)) return avatar;

    const avatarBase =
      wx.getStorageSync('avatarBaseUrl') ||
      (getApp() && getApp().globalData && getApp().globalData.avatarBaseUrl) ||
      buildUrl('/data/avator');
    const host = String(avatarBase).replace(/\/data\/avator\/?$/i, '');

    const normalizedPath = avatar.replace(/\\/g, '/');
    const lowerNormalized = normalizedPath.toLowerCase();
    const dataAvatarIdx = lowerNormalized.indexOf('/data/avator/');
    if (dataAvatarIdx >= 0) {
      const publicPath = normalizedPath.slice(dataAvatarIdx);
      return `${host}${publicPath}`;
    }

    const dataAvatarIdxNoLeading = lowerNormalized.indexOf('data/avator/');
    if (dataAvatarIdxNoLeading >= 0) {
      const publicPath = normalizedPath.slice(dataAvatarIdxNoLeading);
      return `${String(host).replace(/\/+$/g, '')}/${String(publicPath).replace(/^\/+/, '')}`;
    }

    if (/^[^/?#]+\.(png|jpe?g|webp|gif)$/i.test(normalizedPath)) {
      return `${String(avatarBase).replace(/\/+$/g, '')}/${normalizedPath}`;
    }

    if (!/^https?:\/\//.test(avatar)) {
      if (avatar.startsWith('/data/')) {
        return `${host}${avatar}`;
      }

      const baseUrl = getBaseUrl();
      avatar = avatar.startsWith('/') ? `${baseUrl}${avatar}` : `${baseUrl}/${avatar}`;
    }

    return avatar;
  }

  const sex = String(user.sex || nested.sex || '').trim();
  if (sex === "1" || /女|female/i.test(sex)) {
    return defaultWoman;
  }
  return defaultMan;
}

Page({
  behaviors: [themeBehavior],
  data: {
    userInfo: null,
    isLoggedIn: false,
    displayName: '',
    displayAvatar: buildUrl('/data/avator/man.jpeg'),
    loginTime: '',
    navlist: [
      { 
        title: '我的消息', 
        icon: 'mail', 
        key: 'message', 
        subTitle: '消息中心',
        count: 0,
        unreadCount: 0,
        color: '#42A5F5',
        bgColor: '#E3F2FD'
      },
      { 
        title: '我的工单', 
        icon: 'desktop', 
        key: 'workorder', 
        subTitle: '待处理',
        count: 0,
        color: '#FFA726',
        bgColor: '#FFF3E0'
      }
    ],
    freenum: 0,
    menuGroups: [
      {
        title: '常用功能',
        items: [
          { 
            id: 1, 
            title: '我的名片', 
            icon: 'user-circle', 
            url: '/pages/my/my-card/index',
            iconColor: '#66BB6A',
            iconBg: '#E8F5E9'
          },
          { 
            id: 2, 
            title: '主题切换', 
            icon: 'mode-light', 
            url: '/pages/my/theme/index',
            iconColor: '#AB47BC',
            iconBg: '#F3E5F5'
          },
        ]
      },
      {
        title: '系统与服务',
        items: [
          { 
            id: 6, 
            title: '系统设置', 
            icon: 'setting', 
            url: '/pages/my/settings/index',
            iconColor: '#42A5F5',
            iconBg: '#E3F2FD'
          },
          { 
            id: 5, 
            title: '意见反馈', 
            icon: 'chat', 
            url: '/pages/my/feedback/index',
            iconColor: '#26C6DA',
            iconBg: '#E0F7FA'
          },
          { 
            id: 3, 
            title: '帮助中心', 
            icon: 'help-circle', 
            url: '/pages/my/help/index',
            iconColor: '#FFCA28',
            iconBg: '#FFF8E1'
          },
          { 
            id: 4, 
            title: '关于我们', 
            icon: 'info-circle', 
            url: '/pages/my/about/index',
            iconColor: '#EC407A',
            iconBg: '#FCE4EC'
          },
        ]
      }
    ]
  },

  /**
   * 刷新登录状态及用户信息
   */
  refreshLoginState() {
    const userInfo = auth.getUserInfo();
    const loggedIn = auth.isLoggedIn();
    const cachedLoginDate = userInfo
      ? (userInfo.login_date || userInfo.loginDate || userInfo.lastLoginTime)
      : '';
    
    /**
     * 获取脱敏显示的昵称/手机号
     */
    const getDisplayName = (u) => {
      if (!u) return '用户';
      const rawName = u.nick_name || u.real_name || u.user_name || u.nickname || u.phonenumber || u.phone || '用户';
      if (/^1[3-9]\d{9}$/.test(rawName)) {
        return rawName.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
      }
      return rawName;
    };

    /**
     * 格式化显示最近登录时间
     */
    const getLoginTime = (u) => {
      if (!u) return '';
      const val = u.login_date || u.loginDate || u.lastLoginTime;
      if (!val) return '';

      if (typeof val === 'string') {
        const raw = val.trim();
        if (!raw) return '';

        const looksLikeIso = raw.includes('T') || /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw);
        if (looksLikeIso) {
          const formatted = formatChinaDateTime(raw);
          return formatted ? formatted.replace(/-/g, '/') : raw;
        }

        return raw.replace(/-/g, '/');
      }

      const formatted = formatChinaDateTime(val);
      return formatted ? formatted.replace(/-/g, '/') : '';
    };

    const displayName = loggedIn ? getDisplayName(userInfo) : '';
    const displayAvatar = resolveAvatar(userInfo);
    const loginTime = loggedIn ? getLoginTime(userInfo) : '';
    
    this.setData({ userInfo, isLoggedIn: loggedIn, displayName, displayAvatar, loginTime });

    if (loggedIn) {
      auth.fetchMe().then((me) => {
        if (me) {
          const mergedUser = !me.login_date && cachedLoginDate
            ? { ...me, login_date: cachedLoginDate }
            : me;

          auth.setUserInfo(mergedUser);
          this.setData({ 
            userInfo: mergedUser,
            isLoggedIn: true, 
            displayName: getDisplayName(mergedUser),
            displayAvatar: resolveAvatar(mergedUser),
            loginTime: getLoginTime(mergedUser)
          });
        }
      });
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      const tabBar = this.getTabBar();
      tabBar.setData({ value: 'my', hidden: false });
      if (typeof tabBar.syncAiEntryVisibility === 'function') {
        // 为什么这里补一次同步：登录页返回后需要立刻刷新底栏登录态，
        // 否则云枢 AI 入口可能继续沿用登录前的隐藏状态。
        tabBar.syncAiEntryVisibility();
      }
    } else {
      const tabBar = this.selectComponent('#tab-bar');
      if (tabBar) {
        tabBar.setData({ value: 'my' });
        if (typeof tabBar.syncAiEntryVisibility === 'function') {
          tabBar.syncAiEntryVisibility();
        }
      }
    }
    this.refreshLoginState();
    this.refreshWorkorderCount();
    this.ensureMessageSocketConnected();
    this.refreshMessageStats();
  },

  onAvatarError(e) {
    const current = String(this.data.displayAvatar || '');
    const userInfo = this.data.userInfo;
    let safeUser = null;
    if (userInfo && typeof userInfo === 'object') {
      safeUser = {
        ...userInfo,
        avatar: '',
        avator: '',
        avatar_url: '',
        avator_url: '',
        avatarUrl: '',
        avatorUrl: '',
        avatarURL: '',
        avatorURL: '',
        headimgurl: '',
        headImgUrl: '',
        portrait: '',
        photo: '',
        image: '',
        img: '',
        icon: '',
        face: '',
      };
    }
    const fallback = resolveAvatar(safeUser);
    if (current === fallback) return;
    this.setData({ displayAvatar: fallback });
    const accountInfo = wx.getAccountInfoSync();
    if (accountInfo.envVersion !== 'release') {
      const errMsg = (e && e.detail && e.detail.errMsg) || '';
      console.log('[My] Avatar load failed:', { src: current, errMsg });
    }
  },

  onCopy() {
    const userInfo = this.data.userInfo;
    const id = userInfo?.id || userInfo?.user_id || '000000';
    wx.setClipboardData({
      data: String(id),
      success: () => wx.showToast({ title: 'ID已复制', icon: 'success' })
    });
  },

  onUnload() {
    this.closeMessageSocket();
  },

  updateMessageNav({ sessionCount = 0, unreadCount = 0 } = {}) {
    const nextNavlist = (this.data.navlist || []).map((item) => {
      if (item.key !== 'message') return item;
      return {
        ...item,
        count: sessionCount,
        unreadCount,
      };
    });
    this.setData({ navlist: nextNavlist });
  },

  async refreshWorkorderCount() {
    if (!auth.isLoggedIn()) {
      this.updateWorkorderNav(0);
      return;
    }

    try {
      const currentUser = auth.getUserInfo() || {};
      const response = await request({
        url: '/sc_wifi_tasklist/',
        method: 'GET',
        data: { page_num: 1, page_size: 100 },
      });
      const payload = response?.data || {};
      let rows = [];
      if (Array.isArray(payload.rows)) {
        rows = payload.rows;
      } else if (Array.isArray(payload.data?.rows)) {
        rows = payload.data.rows;
      } else if (Array.isArray(payload.items)) {
        rows = payload.items;
      }
      const todoCount = rows
        .filter((task) => (
          taskMatchesCurrentUser(task, currentUser) &&
          getWifiTaskTabKey(task.status || task.task_status) === 'todo'
        ))
        .reduce((count, task) => {
          const points = Array.isArray(task.point_details)
            ? task.point_details
            : parsePointCoords(task.point_coords || task.pointCoords || task.points);
          return count + (points.length || 1);
        }, 0);

      this.updateWorkorderNav(todoCount);
    } catch (error) {
      console.warn('[My] Failed to refresh workorder count', error);
    }
  },

  updateWorkorderNav(count) {
    const nextNavlist = (this.data.navlist || []).map((item) => (
      item.key === 'workorder' ? { ...item, count: Number(count) || 0 } : item
    ));
    this.setData({ navlist: nextNavlist });
  },

  scheduleRefreshMessageStats() {
    if (this.messageStatsTimer) return;
    this.messageStatsTimer = setTimeout(() => {
      this.messageStatsTimer = null;
      this.refreshMessageStats();
    }, 800);
  },

  async refreshMessageStats() {
    if (!auth.ensureLogin({ showToast: false, redirectToLogin: false })) {
      this.updateMessageNav({ sessionCount: 0, unreadCount: 0 });
      return;
    }
    if (this.refreshingMessageStats) return;
    this.refreshingMessageStats = true;
    try {
      const res = await request({
        url: CHAT_API.listSessions,
        method: 'GET',
        data: { page: 1, size: 100 },
      });
      if (!res || res.statusCode !== 200) {
        throw res;
      }

      const conversations = mergeConversations(
        extractList(res.data)
          .map(normalizeConversation)
          .filter((c) => c.id),
      );
      saveCachedConversations(conversations);

      const sessionCount = conversations.length;
      const unreadCount = conversations.reduce(
        (sum, c) => sum + (Number(c.unreadCount) || 0),
        0,
      );
      this.updateMessageNav({ sessionCount, unreadCount });
    } catch (e) {
      const cached = loadCachedConversations();
      const sessionCount = cached.length;
      const unreadCount = cached.reduce(
        (sum, c) => sum + (Number(c.unreadCount) || 0),
        0,
      );
      this.updateMessageNav({ sessionCount, unreadCount });
      String(e);
    } finally {
      this.refreshingMessageStats = false;
    }
  },

  ensureMessageSocketConnected() {
    if (this.messageSocketTask) return;
    if (!auth.ensureLogin({ showToast: false, redirectToLogin: false })) return;
    try {
      const token = auth.getToken();
      if (!token) return;
      const wsUrl = buildWsUrl(token);
      this.messageSocketTask = wx.connectSocket({ url: wsUrl });
      const socket = this.messageSocketTask;
      socket.onClose(() => {
        this.messageSocketTask = null;
      });
      socket.onError(() => {
        this.messageSocketTask = null;
      });
      socket.onMessage((event) => {
        this.handleMessageSocket(event);
      });
    } catch (e) {
      String(e);
      this.messageSocketTask = null;
    }
  },

  closeMessageSocket() {
    if (!this.messageSocketTask) return;
    try {
      this.messageSocketTask.close({ code: 1000, reason: 'page unload' });
    } catch (e) {
      String(e);
    }
    this.messageSocketTask = null;
  },

  handleMessageSocket(event) {
    const rawText = decodeSocketData(event?.data);
    if (!rawText) return;

    if (rawText === 'ping' && this.messageSocketTask) {
      try {
        this.messageSocketTask.send({ data: 'pong' });
      } catch (e) {
        String(e);
      }
      return;
    }

    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch (e) {
      return;
    }

    const eventName = normalizeText(payload?.event || payload?.type);
    if (eventName === 'chat_message' || eventName === 'chat_message_revoked') {
      this.scheduleRefreshMessageStats();
    }
  },

  handleProfileTap() {
    auth.ensureLogin();
  },

  handleAction(e) {
    if (!auth.ensureLogin()) return;
    const type = e.currentTarget.dataset.type;
    
    if (type === 'workorder') {
      this.navigateToMyWorkorder();
    } else if (type === 'message') {
      wx.navigateTo({ url: '/pages/chat/index' });
    } else {
      wx.showToast({
        title: '功能开发中...',
        icon: 'none'
      });
    }
  },

  navigateToMyWorkorder() {
    if (!auth.ensureLogin()) return;
    wx.switchTab({
      url: '/pages/workorder/index',
      fail: (err) => {
        console.error('跳转失败:', err);
        // 如果分包加载失败，尝试使用 reLaunch 或提示用户
        wx.showToast({ title: '页面跳转失败，请重试', icon: 'none' });
      }
    });
  },

  handleMenu(e) {
    const url = e.currentTarget.dataset.url;

    if (url === '/pages/my/settings/index' || url === '/pages/my/feedback/index') {
      wx.showToast({
        title: '功能开发中',
        icon: 'none',
      });
      return;
    }

    if (!auth.ensureLogin()) return;
    if (url) {
      wx.navigateTo({ url });
    } else {
      wx.showToast({
        title: '功能开发中',
        icon: 'none'
      });
    }
  },

  handleChangePassword() {
    if (!auth.ensureLogin()) return;
    this.selectComponent("#change-password-popup")?.open();
  },

  async handleLogout() {
    const res = await wx.showModal({
      title: '退出登录',
      content: '确定要退出登录吗？'
    });
    if (!res.confirm) return;

    await auth.logout();
    const app = getApp?.();
    if (app?.globalData) {
      app.globalData.userInfo = null;
    }
    this.refreshLoginState();
    wx.reLaunch({ url: '/pages/login/index' });
  }
});
