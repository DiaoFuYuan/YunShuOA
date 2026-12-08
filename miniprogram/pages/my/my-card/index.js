const auth = require("../../../utils/session/auth");
const themeBehavior = require("../../../utils/ui/themeBehavior");

const { request, getBaseUrl, buildUrl } = require("../../../utils/network/request");

function resolveAvatar(user) {
  const defaultMan = buildUrl("/data/avator/man.jpeg");
  const defaultWoman = buildUrl("/data/avator/woman.png");
  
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
    "";

  let avatar = "";
  if (candidate && typeof candidate === "object" && candidate.url) {
    avatar = String(candidate.url || "").trim();
  } else {
    avatar = String(candidate || "").trim();
  }

  if (avatar && avatar !== "null" && avatar !== "undefined") {
    if (/^data:image\//i.test(avatar)) return avatar;

    const avatarBase =
      wx.getStorageSync("avatarBaseUrl") ||
      (getApp() && getApp().globalData && getApp().globalData.avatarBaseUrl) ||
      buildUrl("/data/avator");
    const host = String(avatarBase).replace(/\/data\/avator\/?$/i, "");

    const normalizedPath = avatar.replace(/\\/g, "/");
    const lowerNormalized = normalizedPath.toLowerCase();
    const dataAvatarIdx = lowerNormalized.indexOf("/data/avator/");
    if (dataAvatarIdx >= 0) {
      const publicPath = normalizedPath.slice(dataAvatarIdx);
      return `${host}${publicPath}`;
    }

    const dataAvatarIdxNoLeading = lowerNormalized.indexOf("data/avator/");
    if (dataAvatarIdxNoLeading >= 0) {
      const publicPath = normalizedPath.slice(dataAvatarIdxNoLeading);
      return `${String(host).replace(/\/+$/g, "")}/${String(publicPath).replace(/^\/+/, "")}`;
    }

    if (/^[^/?#]+\.(png|jpe?g|webp|gif)$/i.test(normalizedPath)) {
      return `${String(avatarBase).replace(/\/+$/g, "")}/${normalizedPath}`;
    }

    if (!/^https?:\/\//.test(avatar)) {
      if (avatar.startsWith("/data/")) {
        return `${host}${avatar}`;
      }

      const baseUrl = getBaseUrl();
      avatar = avatar.startsWith("/") ? `${baseUrl}${avatar}` : `${baseUrl}/${avatar}`;
    }

    return avatar;
  }

  const sex = String(user.sex || nested.sex || "").trim();
  if (sex === "1" || /女|female/i.test(sex)) {
    return defaultWoman;
  }
  return defaultMan;
}

Page({
  behaviors: [themeBehavior],
  data: {
    userInfo: {
      name: "",
      realName: "", // 新增真实姓名
      nickName: "", // 新增昵称
      enName: "",
      title: "",
      department: "",
      avatar: buildUrl("/data/avator/man.jpeg"),
      phone: "",
      email: "",
      address: "",
      wechat: "",
      isVerified: false,
    },
    isLoading: true,
    editVisible: false,
    editForm: {},
    submitting: false,
    loginRequired: false,
  },

  onShow() {
    this.initData();
  },

  async initData() {
    // 1. 尝试从缓存获取并立即展示
    const user = auth.getUserInfo();
    if (user) {
      this.mapUserInfo(user);
      this.setData({ loginRequired: false });
    }

    // 2. 总是尝试网络请求刷新数据 (Stale-while-revalidate)
    // 如果没有缓存，显示 loading；如果有缓存，静默刷新
    if (!user) {
      wx.showLoading({ title: "加载中..." });
    }

    const freshUser = await auth.fetchMe();

    if (!user) {
      wx.hideLoading();
    }

    if (freshUser) {
      this.mapUserInfo(freshUser);
      this.setData({ loginRequired: false });
    } else if (!user) {
      this.setData({ loginRequired: true });
    }

    this.setData({ isLoading: false });
  },

  mapUserInfo(user) {
    const accountInfo = wx.getAccountInfoSync();
    if (accountInfo.envVersion !== "release") {
      console.log("Mapping user info:", user);
    }

    // 数据映射逻辑，处理空值
    const info = {
      realName: user.real_name || "",
      nickName: user.nick_name || user.nickname || "",
      name: user.real_name || user.nick_name || user.nickname || "未填写姓名",
      enName: user.user_name || "", // 英文名暂用账号名代替
      title: user.post_name || user.job_title || "暂无职位",
      department:
        user.department ||
        user.dept?.deptName ||
        user.dept?.dept_name ||
        user.dept_name ||
        "",
      avatar: resolveAvatar(user),
      phone: user.phonenumber || user.phone || "未填写",
      email: user.email || "未填写",
      address: user.address || user.location || "未填写地址",
      wechat: user.wechat || "暂未绑定",
      isVerified: true, // 登录用户默认视为认证用户
    };

    this.setData({ userInfo: info });
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: "/pages/my/index",
    });
  },

  handleShare() {
    wx.showToast({
      title: "名片已发送",
      icon: "success",
    });
  },

  handleCall() {
    if (!auth.ensureLogin()) return;
    const phoneNumber = this.data.userInfo.phone;
    if (!phoneNumber || phoneNumber === "未填写") {
      wx.showToast({
        title: "暂无电话号码",
        icon: "none",
      });
      return;
    }
    wx.makePhoneCall({
      phoneNumber,
    });
  },

  onShareAppMessage() {
    return {
      title: `${this.data.userInfo.name}的名片`,
      path: "/pages/my/my-card/index",
    };
  },

  // 编辑相关方法
  handleEdit() {
    if (!auth.ensureLogin()) return;
    const { userInfo } = this.data;
    this.setData({
      editVisible: true,
      editForm: {
        realName: userInfo.realName || userInfo.name, // 真实姓名
        nickName: userInfo.nickName, // 昵称
        // name: userInfo.name !== '未填写姓名' ? userInfo.name : '', // 旧字段废弃
        // title: userInfo.title !== '暂无职位' ? userInfo.title : '', // 数据库无此字段
        department:
          userInfo.department !== "暂无部门" ? userInfo.department : "",
        email: userInfo.email !== "未填写" ? userInfo.email : "",
        // address: userInfo.address !== '未填写地址' ? userInfo.address : '', // 数据库无此字段
        // wechat: userInfo.wechat !== '暂未绑定' ? userInfo.wechat : '' // 数据库无此字段
      },
    });
  },

  onVisibleChange(e) {
    this.setData({ editVisible: e.detail.visible });
  },

  closeEdit() {
    this.setData({ editVisible: false });
  },

  onInputChange(e) {
    const { field } = e.currentTarget.dataset;
    const { value } = e.detail;
    this.setData({
      [`editForm.${field}`]: value,
    });
  },

  async submitEdit() {
    if (!auth.ensureLogin()) return;
    const { editForm } = this.data;

    // 基础校验
    /* 真实姓名不可修改，故不再校验
    if (!editForm.name) {
      wx.showToast({ title: '请输入姓名', icon: 'none' });
      return;
    }
    */

    this.setData({ submitting: true });

    try {
      // 构造更新数据，映射回后端字段
      // 注意：只发送数据库 sys_user 表中真实存在的字段
      const updateData = {
        // real_name: editForm.name, // 真实姓名不可修改
        nick_name: editForm.nickName,
        department: editForm.department, // 对应数据库 sys_user 表中的 department 字段
        email: editForm.email,
      };

      // 调用更新接口
      // 还原为 /auth/update，配合 response check 修正
      const res = await request({
        url: "/auth/update",
        method: "PUT",
        data: updateData,
      });

      // 后端直接返回更新后的用户对象（状态码 200），或者标准的 { code: 200 } 格式
      // 根据截图，成功时返回的是 HTTP 200 且 body 为用户对象
      if (res.statusCode === 200 || res.data?.code === 200) {
        wx.showToast({ title: "修改成功", icon: "success" });
        this.closeEdit();
        // 刷新本地数据
        const newUser = await auth.fetchMe();

        // 兜底：如果后端未返回 department 但我们刚刚更新了它，手动补全本地缓存
        if (newUser && !newUser.department && updateData.department) {
          console.log("Patching missing department in local cache");
          newUser.department = updateData.department;
          auth.setUserInfo(newUser);
        }

        this.initData();
      } else {
        wx.showToast({ title: res.data?.msg || "修改失败", icon: "none" });
      }
    } catch (err) {
      console.error(err);
      wx.showToast({ title: "网络请求失败", icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },

  openChangePassword() {
    if (!auth.ensureLogin()) return;
    this.selectComponent("#change-password-popup")?.open();
  },

  goLogin() {
    auth.ensureLogin();
  },
});
