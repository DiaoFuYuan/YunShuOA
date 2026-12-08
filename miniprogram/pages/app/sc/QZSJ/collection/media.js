/**
 * 媒体与文件选择封装。
 * 统一把「用户取消」转换为 null，避免页面里到处判断 errMsg。
 */
function chooseMedia(options) {
  return new Promise((resolve, reject) => {
    wx.chooseMedia(
      Object.assign({}, options, {
        success: resolve,
        fail(err) {
          if (/cancel/i.test((err && err.errMsg) || '')) {
            resolve(null)
          } else {
            reject(err)
          }
        }
      })
    )
  })
}

function chooseMessageFile(options) {
  return new Promise((resolve, reject) => {
    wx.chooseMessageFile(
      Object.assign({}, options, {
        success: resolve,
        fail(err) {
          if (/cancel/i.test((err && err.errMsg) || '')) {
            resolve(null)
          } else {
            reject(err)
          }
        }
      })
    )
  })
}

module.exports = {
  chooseMedia,
  chooseMessageFile
}
