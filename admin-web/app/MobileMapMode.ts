import { DEFAULT_DISTRICT_MAP_ID } from "./MapManagement/core/DistrictMapConfig";

type LocationLike = Pick<Location, "hostname" | "pathname" | "search">;

export type MobileMapRequest = {
  enabled: boolean;
  mapId: string;
};

export function getMobileMapRequest(location: LocationLike = window.location): MobileMapRequest {
  const params = new URLSearchParams(location.search);
  return {
    enabled: location.pathname.endsWith("/mobile-map.html") || params.get("mobileMap") === "1",
    mapId: params.get("map") || DEFAULT_DISTRICT_MAP_ID,
  };
}
