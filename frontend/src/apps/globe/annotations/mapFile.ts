/** An annotated map: a GeoJSON file named "<name>.map.json". Apart from the model, so other apps don't load Cesium for it. */
export const MAP_EXTENSION = ".map.json";
export const isMapFile = (name: string): boolean => name.toLowerCase().endsWith(MAP_EXTENSION);
export const mapName = (path: string): string => {
  const name = path.split("/").pop() ?? path;
  return isMapFile(name) ? name.slice(0, -MAP_EXTENSION.length) : name;
};
