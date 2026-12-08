const { pickFirstFilled } = require("../../opportunityFields");

function pickPhotoCheckinLocationText(formData = {}) {
  // WHY: 地址通常比地点名称更完整，先展示地址可减少后续照片留痕时的歧义；
  // 若地址为空，再回退到地点名称，保证拍照打卡仍有可识别的位置描述。
  return pickFirstFilled(formData.report_location_address, formData.report_location_name);
}

function buildPhotoCheckinWatermarkLines({
  reporterName = "",
  reporterPhone = "",
  photoTimeText = "",
  locationText = "",
} = {}) {
  return [
    `填写人：${String(reporterName || "").trim() || "未知"}`,
    `电话号码：${String(reporterPhone || "").trim() || "未知"}`,
    `拍照时间：${String(photoTimeText || "").trim() || "未知"}`,
    `填写地点：${String(locationText || "").trim() || "未知"}`,
  ];
}

function splitTextByMaxChars(text, maxCharsPerLine) {
  const normalizedText = String(text || "").trim();
  const normalizedMax = Math.max(1, Number(maxCharsPerLine) || 18);
  if (!normalizedText) return [""];

  const result = [];
  let current = "";

  normalizedText.split(/(\s+)/).forEach((part) => {
    if (!part) return;
    if (/^\s+$/.test(part)) {
      if (current && !current.endsWith(" ")) current += " ";
      return;
    }

    if (part.length > normalizedMax) {
      if (current.trim()) {
        result.push(current.trim());
        current = "";
      }
      for (let index = 0; index < part.length; index += normalizedMax) {
        result.push(part.slice(index, index + normalizedMax));
      }
      return;
    }

    const next = current ? `${current}${part}` : part;
    if (next.trim().length > normalizedMax && current.trim()) {
      result.push(current.trim());
      current = part;
      return;
    }
    current = next;
  });

  if (current.trim()) result.push(current.trim());
  return result.length ? result : [normalizedText];
}

function buildPhotoCheckinWatermarkDisplayLines(input = {}, options = {}) {
  const maxCharsPerLine = Math.max(8, Number(options.maxCharsPerLine) || 18);
  const reporterName = String(input.reporterName || "").trim() || "未知";
  const reporterPhone = String(input.reporterPhone || "").trim() || "未知";
  const photoTimeText = String(input.photoTimeText || "").trim() || "未知";
  const locationText = String(input.locationText || "").trim() || "未知";
  const locationPrefix = "填写地点：";
  const firstLocationLimit = Math.max(1, maxCharsPerLine - locationPrefix.length);
  const locationChunks = splitTextByMaxChars(locationText, firstLocationLimit);
  const firstLocation = `${locationPrefix}${locationChunks[0] || ""}`;
  const remainingLocation = locationChunks
    .slice(1)
    .flatMap((line) => splitTextByMaxChars(line, maxCharsPerLine));

  return [
    `填写人：${reporterName}`,
    `电话号码：${reporterPhone}`,
    `拍照时间：${photoTimeText}`,
    firstLocation,
    ...remainingLocation,
  ];
}

function buildPhotoCheckinExportSize({ width, height, maxEdge = 1280 } = {}) {
  const sourceWidth = Number(width);
  const sourceHeight = Number(height);
  const normalizedMaxEdge = Number(maxEdge) > 0 ? Number(maxEdge) : 1600;

  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) {
    return { width: normalizedMaxEdge, height: normalizedMaxEdge, scale: 1 };
  }

  const longestEdge = Math.max(sourceWidth, sourceHeight);
  // WHY: 以最长边为基准压缩，能在横图和竖图之间保持统一的体积上限，
  // 同时尽量保留原始宽高比，避免水印照片被拉伸变形。
  const scale = longestEdge > normalizedMaxEdge ? normalizedMaxEdge / longestEdge : 1;

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
    scale,
  };
}

module.exports = {
  buildPhotoCheckinExportSize,
  buildPhotoCheckinWatermarkDisplayLines,
  buildPhotoCheckinWatermarkLines,
  pickPhotoCheckinLocationText,
};
