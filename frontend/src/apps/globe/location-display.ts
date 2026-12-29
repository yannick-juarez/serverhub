/** How graph locations are drawn on the globe. */
export type LocationDisplay = "dots" | "gather" | "heatmap";

export const LOCATION_DISPLAYS: LocationDisplay[] = ["dots", "gather", "heatmap"];

const STORAGE_KEY = "globeLocationDisplay";
/** Before the display choice, only gathering could be turned off. */
const LEGACY_GROUP_KEY = "globeGroupLocations";

export const isLocationDisplay = (value: unknown): value is LocationDisplay => LOCATION_DISPLAYS.includes(value as LocationDisplay);

export function readLocationDisplay(storage: Pick<Storage, "getItem"> | undefined): LocationDisplay {
  const stored = storage?.getItem(STORAGE_KEY);
  if (isLocationDisplay(stored)) return stored;
  return storage?.getItem(LEGACY_GROUP_KEY) === "0" ? "dots" : "gather";
}

const SHOW_MORE_KEY = "globeLocationsShowMore";

export const readShowMoreLocations = (storage: Pick<Storage, "getItem"> | undefined): boolean => storage?.getItem(SHOW_MORE_KEY) === "1";

export function saveShowMoreLocations(storage: Pick<Storage, "setItem"> | undefined, showMore: boolean): void {
  storage?.setItem(SHOW_MORE_KEY, showMore ? "1" : "0");
}

const FILTER_BY_TIME_KEY = "globeLocationsFilterByTime";

/** Whether dated locations show only while the timeline's cursor is within them (the default), or all the time. */
export const readFilterByTime = (storage: Pick<Storage, "getItem"> | undefined): boolean => storage?.getItem(FILTER_BY_TIME_KEY) !== "0";

export function saveFilterByTime(storage: Pick<Storage, "setItem"> | undefined, filterByTime: boolean): void {
  storage?.setItem(FILTER_BY_TIME_KEY, filterByTime ? "1" : "0");
}

export function saveLocationDisplay(storage: Pick<Storage, "setItem"> | undefined, display: LocationDisplay): void {
  storage?.setItem(STORAGE_KEY, display);
}
