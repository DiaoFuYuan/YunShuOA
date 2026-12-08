const LIST_PAGE_URL = "/pages/app/jk/SJXS/SJLB/index";

Page({
  onLoad() {
    wx.redirectTo({
      url: LIST_PAGE_URL,
      fail: () => {
        wx.reLaunch({ url: LIST_PAGE_URL });
      },
    });
  },
});
