const VIDEO_UPLOAD_TIMEOUT = 10 * 60 * 1000;
const PHOTO_UPLOAD_TIMEOUT = 2 * 60 * 1000;
const UPLOAD_IDLE_TIMEOUT = 90 * 1000;

function normalizeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function firstText(values) {
  for (let i = 0; i < values.length; i += 1) {
    const text = normalizeString(values[i]);
    if (text) return text;
  }
  return "";
}

function getFileName(filePath) {
  const cleanPath = normalizeString(filePath).split("?")[0].split("#")[0];
  const parts = cleanPath.split(/[\\/]/);
  return parts[parts.length - 1] || "";
}

function normalizeDuration(value) {
  const duration = Number(value);
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

function resolveChooseMediaVideo(result = {}) {
  const tempFiles = Array.isArray(result.tempFiles) ? result.tempFiles : [];
  const file = tempFiles[0] || result.tempFile || {};
  const tempFilePath = firstText([
    file.tempFilePath,
    file.path,
    file.filePath,
    file.url,
    result.tempFilePath,
    result.path,
    result.filePath,
    result.url,
  ]);
  const thumbTempFilePath = firstText([
    file.thumbTempFilePath,
    file.thumbPath,
    file.coverTempFilePath,
    file.poster,
    result.thumbTempFilePath,
    result.thumbPath,
    result.coverTempFilePath,
    result.poster,
  ]);

  return {
    tempFilePath,
    thumbTempFilePath,
    videoName: getFileName(tempFilePath) || "现场视频",
    duration: normalizeDuration(file.duration || result.duration),
  };
}

function getUploadedFileUrl(response) {
  return [200, 201].includes(response.statusCode) ? normalizeString(response.data?.url) : "";
}

function getVideoUploadError(data) {
  const message = typeof data === "string" ? data.trim() : firstText([data?.message, data?.msg, data?.detail]);
  return message.startsWith("<") ? "" : message;
}

function isVideoFormatError(response) {
  return response.data?.error_code === "FILE_TYPE_MISMATCH"
    || /魔数|mime\s*(?:(?:类型|type)\s*)?(?:不匹配|mismatch)/i.test(getVideoUploadError(response.data));
}

async function uploadMedia(filePath, kind, label, timeout, uploadFile, onStatus) {
  onStatus?.(`${label}上传中…`);
  try {
    return await uploadFile({
      url: `/sc_qjgl/upload/${kind}`,
      filePath,
      name: "file",
      timeout,
      idleTimeout: UPLOAD_IDLE_TIMEOUT,
      onProgress: (progress) => {
        onStatus?.(progress >= 100 ? "等待服务器确认…" : `${label}上传中 ${progress}%`);
      },
    });
  } catch (error) {
    throw new Error(getVideoUploadError(error?.data) || error?.message || `${label}上传失败，请重试`);
  }
}

async function uploadQjglPhoto(filePath, uploadFile, onStatus, index) {
  const label = `第${index}张照片`;
  const response = await uploadMedia(filePath, "image", label, PHOTO_UPLOAD_TIMEOUT, uploadFile, onStatus);
  const url = getUploadedFileUrl(response);
  if (!url) throw new Error(getVideoUploadError(response.data) || `${label}上传失败，请重试`);
  return url;
}

async function uploadQjglVideo(filePath, uploadFile, onStatus) {
  const response = await uploadMedia(filePath, "video", "原视频", VIDEO_UPLOAD_TIMEOUT, uploadFile, onStatus);
  const videoUrl = getUploadedFileUrl(response);
  if (videoUrl) return videoUrl;

  if (response.statusCode === 413) {
    throw new Error("视频超过上传大小限制，请选择较小的视频");
  }
  if (isVideoFormatError(response)) {
    throw new Error("视频未通过服务器校验，原视频已保留");
  }
  throw new Error(getVideoUploadError(response.data) || "视频上传失败，请重试");
}

module.exports = {
  resolveChooseMediaVideo,
  uploadQjglPhoto,
  uploadQjglVideo,
};
