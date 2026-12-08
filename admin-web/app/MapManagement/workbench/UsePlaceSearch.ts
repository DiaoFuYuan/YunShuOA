import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { fetchPlaceSuggestion, type PlaceSuggestion } from "../../Api/AmapApi";
import type { DistrictMapCard } from "../core/DistrictMapConfig";

const PLACE_SEARCH_DEBOUNCE_MS = 300;

type UsePlaceSearchOptions = {
  mapCard: DistrictMapCard;
  mapRef: MutableRefObject<MapEngine.Map | null>;
};

export function usePlaceSearch({ mapCard, mapRef }: UsePlaceSearchOptions) {
  const [searchKeyword, setSearchKeyword] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const handleSearchChange = useCallback((value: string) => {
    setSearchKeyword(value);
    clearPendingSearch(searchTimerRef, searchAbortRef);

    if (!value.trim()) {
      setSuggestions([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(() => {
      const controller = new AbortController();
      searchAbortRef.current = controller;

      fetchPlaceSuggestion(value, mapCard.searchRegion)
        .then((results) => {
          if (controller.signal.aborted) return;
          setSuggestions(results);
          setIsSearching(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setSuggestions([]);
          setIsSearching(false);
        });
    }, PLACE_SEARCH_DEBOUNCE_MS);
  }, [mapCard.searchRegion]);

  const handleSelectSuggestion = useCallback((suggestion: PlaceSuggestion) => {
    setSearchKeyword(suggestion.title);
    setSuggestions([]);

    const map = mapRef.current;
    if (!map) return;

    const center = new MapEngine.LatLng(suggestion.location.lat, suggestion.location.lng);
    map.setCenter(center);
    map.setZoom(16);
  }, [mapRef]);

  useEffect(() => (
    () => clearPendingSearch(searchTimerRef, searchAbortRef)
  ), []);

  return {
    searchKeyword,
    suggestions,
    isSearching,
    handleSearchChange,
    handleSelectSuggestion,
  };
}

function clearPendingSearch(
  searchTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>,
  searchAbortRef: MutableRefObject<AbortController | null>,
) {
  if (searchTimerRef.current) {
    clearTimeout(searchTimerRef.current);
    searchTimerRef.current = null;
  }
  if (searchAbortRef.current) {
    searchAbortRef.current.abort();
    searchAbortRef.current = null;
  }
}
