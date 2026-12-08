const auth = require("../../../utils/session/auth");
const { buildTrustedFileUrl, request } = require("../../../utils/network/request");

const IMAGE_EXTS = ["jpg", "jpeg", "png", "gif", "webp", "bmp"];
const TEXT_EXTS = ["txt", "csv", "log", "json", "xml", "md"];

function getExt(url) {
  return String(url || "").split(".").pop().toLowerCase();
}

function downloadAuthFile(fileUrl) {
  const token = auth.getToken();
  if (!token) return Promise.reject(new Error("未登录"));

  const finalUrl = buildTrustedFileUrl(fileUrl);

  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: finalUrl,
      header: { Authorization: `Bearer ${token}` },
      success: (res) => {
        if (res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath);
        } else {
          reject(new Error(`下载失败 (${res.statusCode})`));
        }
      },
      fail: reject,
    });
  });
}

Component({
  properties: {
    visible: {
      type: Boolean,
      value: false,
    },
    fileUrl: {
      type: String,
      value: "",
    },
    fileName: {
      type: String,
      value: "",
    },
  },

  data: {
    loading: false,
    error: "",
    viewerType: "", // 'image' | 'text' | 'office'
    localPath: "", // temp file path for images
    textContent: "", // text content for text files
  },

  observers: {
    "visible, fileUrl": function visibleFileUrlObserver(visible, fileUrl) {
      if (visible && fileUrl) {
        this.loadFile(fileUrl);
      } else if (!visible) {
        this.reset();
      }
    },
  },

  methods: {
    reset() {
      this.setData({
        loading: false,
        error: "",
        viewerType: "",
        localPath: "",
        textContent: "",
      });
    },

    async loadFile(fileUrl) {
      this.setData({ loading: true, error: "", viewerType: "", localPath: "", textContent: "" });

      const ext = getExt(fileUrl);

      try {
        if (IMAGE_EXTS.includes(ext)) {
          const tempPath = await downloadAuthFile(fileUrl);
          this.setData({ viewerType: "image", localPath: tempPath, loading: false });
          return;
        }

        if (TEXT_EXTS.includes(ext)) {
          const res = await request({ url: buildTrustedFileUrl(fileUrl) });

          if (res.statusCode === 200) {
            const text = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
            this.setData({ viewerType: "text", textContent: text, loading: false });
          } else {
            this.setData({ error: `文件加载失败 (${res.statusCode})`, loading: false });
          }
          return;
        }

        // Office / PDF / other docs
        const tempPath = await downloadAuthFile(fileUrl);
        this.setData({ loading: false });

        wx.openDocument({
          filePath: tempPath,
          fileType: ext,
          fail: () => {
            this.setData({
              viewerType: "office",
              localPath: tempPath,
              error: "该文件类型暂不支持预览",
            });
          },
        });
      } catch (err) {
        console.error("File viewer error:", err);
        this.setData({ error: err.message || "文件加载失败", loading: false });
      }
    },

    onClose() {
      this.triggerEvent("close");
    },

    onPreviewImage() {
      const path = this.data.localPath;
      if (path) {
        wx.previewImage({ current: path, urls: [path] });
      }
    },

    onRetry() {
      const url = this.properties.fileUrl;
      if (url) this.loadFile(url);
    },
  },
});
