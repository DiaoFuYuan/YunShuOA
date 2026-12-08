const { pickFirstFilled } = require("../../opportunityFields");
const { normalizeReportLocation } = require("./form");

const REPORT_LOCATION_NEARBY_RADIUS = 1000;

function toFiniteNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function calculateGeoDistanceMeters(start, end) {
  const startLat = toFiniteNumber(start?.latitude);
  const startLng = toFiniteNumber(start?.longitude);
  const endLat = toFiniteNumber(end?.latitude);
  const endLng = toFiniteNumber(end?.longitude);
  if (startLat === null || startLng === null || endLat === null || endLng === null) return null;

  const radius = 6371000;
  const toRad = (degree) => (degree * Math.PI) / 180;
  const dLat = toRad(endLat - startLat);
  const dLng = toRad(endLng - startLng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(startLat)) *
      Math.cos(toRad(endLat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function createReportLocationSearchOption(source = {}) {
  const latitude = toFiniteNumber(source.latitude ?? source.location?.lat);
  const longitude = toFiniteNumber(source.longitude ?? source.location?.lng);
  const name = pickFirstFilled(source.name, source.title, source.label, "当前位置");
  const address = pickFirstFilled(source.address, source.addr);
  const rawDistance =
    source.distance !== undefined && source.distance !== null
      ? source.distance
      : source._distance;
  const distance = toFiniteNumber(rawDistance);
  if (latitude === null || longitude === null) return null;

  return {
    value: `${name}_${latitude}_${longitude}`,
    label: address && address !== name ? `${name} · ${address}` : name,
    name,
    address,
    latitude,
    longitude,
    distance,
  };
}

function normalizeReportLocationOptionDistance(option, currentLocation) {
  const explicitDistance = toFiniteNumber(option?.distance);
  if (explicitDistance !== null) return explicitDistance;
  return calculateGeoDistanceMeters(currentLocation, option);
}

function buildNearbyReportLocationOptions(currentLocation, options) {
  const uniqueOptions = new Map();

  (Array.isArray(options) ? options : []).forEach((option) => {
    if (!option) return;
    const distance = normalizeReportLocationOptionDistance(option, currentLocation);
    // WHY: 用户明确要求“附近 1 公里都可以选择”，因此默认候选和搜索候选都在前端先做一次半径裁剪，
    // 避免接口返回更远地点时仍然混入列表，导致体验与业务口径不一致。
    if (distance === null || distance > REPORT_LOCATION_NEARBY_RADIUS) return;

    const uniqueKey = `${option.latitude}_${option.longitude}_${option.name}`;
    if (uniqueOptions.has(uniqueKey)) return;
    uniqueOptions.set(uniqueKey, {
      ...option,
      distance,
    });
  });

  return Array.from(uniqueOptions.values()).sort((left, right) => left.distance - right.distance);
}

function getReportLocationValidationMessage(
  formData,
  { maxDistance = 2000, maxAccuracy = 500 } = {},
) {
  const latitude = toFiniteNumber(formData?.report_location_latitude);
  const longitude = toFiniteNumber(formData?.report_location_longitude);
  const locationText = pickFirstFilled(
    formData?.report_location_address,
    formData?.report_location_name,
  );
  if (!locationText || latitude === null || longitude === null) {
    return "请获取填写地点";
  }

  const accuracy = toFiniteNumber(formData.report_location_accuracy);
  if (accuracy !== null && accuracy > maxAccuracy) {
    return "当前定位精度较低，请重新获取填写地点";
  }

  const distance = toFiniteNumber(formData.report_location_distance);
  if (distance === null) return "请重新获取填写地点";
  if (distance > maxDistance) {
    return "填写地点必须在当前定位2公里范围内";
  }

  return "";
}

function buildReportLocationPayload(formData) {
  const reportLocation = normalizeReportLocation(formData);
  return {
    location: pickFirstFilled(
      reportLocation.report_location_address,
      reportLocation.report_location_name,
    ),
  };
}

module.exports = {
  buildNearbyReportLocationOptions,
  buildReportLocationPayload,
  calculateGeoDistanceMeters,
  createReportLocationSearchOption,
  getReportLocationValidationMessage,
};
