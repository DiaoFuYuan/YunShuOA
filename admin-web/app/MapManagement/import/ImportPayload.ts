import * as XLSX from "xlsx";
import type { ImportRow } from "./ImportParser";

export const MAX_IMPORT_BATCH_SIZE = 10000;

export type ApiImportRow = {
  date: string | null;
  city: string;
  district: string;
  service_center: string;
  market_grid: string;
  wifi_mac: string;
  wifi_operator: string;
  longitude: number | null;
  latitude: number | null;
  building_id: string | null;
  property_id: string | null;
  village_id: string | null;
  grid_id: string | null;
  micro_grid_id: string | null;
  connected_devices: number | null;
  strongest_signal: number | null;
  total_samples: number | null;
  poor_samples: number | null;
  poor_sample_ratio: number | null;
  my_broadband_other_number: number | null;
  other_broadband_my_number: number | null;
  my_broadband_my_number: number | null;
  other_broadband_other_number: number | null;
  samples_8_12: number | null;
  samples_12_18: number | null;
  samples_18_24: number | null;
  samples_0_8: number | null;
  sample_ratio_8_12: number | null;
  sample_ratio_12_18: number | null;
  sample_ratio_18_24: number | null;
  sample_ratio_0_8: number | null;
  concentration_period: string | null;
};

export type ImportBatch = {
  offset: number;
  rows: ApiImportRow[];
};

export function buildImportBatches(
  rows: ImportRow[],
  batchSize = MAX_IMPORT_BATCH_SIZE
): ImportBatch[] {
  const batches: ImportBatch[] = [];
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    batches.push({
      offset,
      rows: rows.slice(offset, offset + batchSize).map(toApiImportRow),
    });
  }
  return batches;
}

export function isValidImportRow(row: ImportRow): boolean {
  const date = formatDate(row["date"] ?? null);
  const city = String(row["city"] ?? "").trim();
  const district = String(row["district"] ?? "").trim();
  const mac = String(row["wifi_mac"] ?? "").trim();
  return Boolean(date && city && district && mac);
}

export function parseNumber(value: string | number | null): number | null {
  if (value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function formatDate(value: string | number | null): string | null {
  if (value === null || value === "") return null;

  if (typeof value === "number") {
    const date = XLSX.SSF.parse_date_code(value);
    if (date) {
      const month = String(date.m).padStart(2, "0");
      const day = String(date.d).padStart(2, "0");
      return `${date.y}-${month}-${day}`;
    }
  }

  const normalized = String(value).trim().replace(/^"|"$/g, "");
  const dateOnly = normalized.split(/\s+/)[0];
  const dashed = dateOnly.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (dashed) {
    return `${dashed[1]}-${dashed[2].padStart(2, "0")}-${dashed[3].padStart(2, "0")}`;
  }

  const compact = dateOnly.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }

  return dateOnly || null;
}

function toApiImportRow(row: ImportRow): ApiImportRow {
  return {
    date: formatDate(row["date"] ?? null),
    city: String(row["city"] ?? ""),
    district: String(row["district"] ?? ""),
    service_center: String(row["service_center"] ?? ""),
    market_grid: String(row["market_grid"] ?? ""),
    wifi_mac: String(row["wifi_mac"] ?? ""),
    wifi_operator: String(row["wifi_operator"] ?? ""),
    longitude: parseNumber(row["longitude"] ?? null),
    latitude: parseNumber(row["latitude"] ?? null),
    building_id: row["building_id"] ? String(row["building_id"]) : null,
    property_id: row["property_id"] ? String(row["property_id"]) : null,
    village_id: row["village_id"] ? String(row["village_id"]) : null,
    grid_id: row["grid_id"] ? String(row["grid_id"]) : null,
    micro_grid_id: row["micro_grid_id"] ? String(row["micro_grid_id"]) : null,
    connected_devices: parseNumber(row["connected_devices"] ?? null),
    strongest_signal: parseNumber(row["strongest_signal"] ?? null),
    total_samples: parseNumber(row["total_samples"] ?? null),
    poor_samples: parseNumber(row["poor_samples"] ?? null),
    poor_sample_ratio: parseNumber(row["poor_sample_ratio"] ?? null),
    my_broadband_other_number: parseNumber(row["my_broadband_other_number"] ?? null),
    other_broadband_my_number: parseNumber(row["other_broadband_my_number"] ?? null),
    my_broadband_my_number: parseNumber(row["my_broadband_my_number"] ?? null),
    other_broadband_other_number: parseNumber(row["other_broadband_other_number"] ?? null),
    samples_8_12: parseNumber(row["samples_8_12"] ?? row["samples_8_13"] ?? null),
    samples_12_18: parseNumber(row["samples_12_18"] ?? row["samples_13_18"] ?? null),
    samples_18_24: parseNumber(row["samples_18_24"] ?? row["samples_18_23"] ?? null),
    samples_0_8: parseNumber(row["samples_0_8"] ?? row["samples_other"] ?? null),
    sample_ratio_8_12: parseNumber(row["sample_ratio_8_12"] ?? row["sample_ratio_8_13"] ?? null),
    sample_ratio_12_18: parseNumber(row["sample_ratio_12_18"] ?? row["sample_ratio_13_18"] ?? null),
    sample_ratio_18_24: parseNumber(row["sample_ratio_18_24"] ?? row["sample_ratio_18_23"] ?? null),
    sample_ratio_0_8: parseNumber(row["sample_ratio_0_8"] ?? row["sample_ratio_other"] ?? null),
    concentration_period: row["concentration_period"] ? String(row["concentration_period"]) : null,
  };
}
