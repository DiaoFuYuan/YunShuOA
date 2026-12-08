function normalizeOptionValues(values) {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  );
}

function pickFirstFilled(...values) {
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return "";
}

function normalizeDigitsOnly(value) {
  return String(value ?? "").replace(/\D/g, "");
}

function normalizeDecimalText(value) {
  const raw = String(value ?? "");
  let result = "";
  let hasDot = false;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (/\d/.test(char)) {
      result += char;
      continue;
    }
    if (char === "." && !hasDot) {
      result += char;
      hasDot = true;
    }
  }

  return result;
}

function isIntegerNumberText(value) {
  return /^\d+$/.test(String(value ?? "").trim());
}

function isDecimalNumberText(value) {
  return /^(?:\d+|\d+\.\d+)$/.test(String(value ?? "").trim());
}

function cloneAlienBusinessMap(source) {
  const nextMap = {};
  Object.keys(source || {}).forEach((key) => {
    nextMap[key] = normalizeOptionValues(source[key]);
  });
  return nextMap;
}

module.exports = {
  normalizeDigitsOnly,
  normalizeDecimalText,
  isIntegerNumberText,
  isDecimalNumberText,
  cloneAlienBusinessMap,
  normalizeOptionValues,
  pickFirstFilled,
};
