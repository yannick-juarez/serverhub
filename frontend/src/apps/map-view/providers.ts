export const mapGridUrl = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Cpath d='M256 0H0V256' fill='none' stroke='white' stroke-width='.5' opacity='.3'/%3E%3C/svg%3E";

export const mapProviders = [
  { name: 'SAT ESRI', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri', maxZoom: 18 },
  { name: 'SAT GEOPT', url: 'https://data.geopf.fr/wmts?REQUEST=GetTile&SERVICE=WMTS&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', attribution: '&copy; Geoportail France', maxZoom: 18 },
  { name: 'DARK', url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', attribution: '&copy; OpenStreetMap contributors &copy; CARTO', maxZoom: 18 },
  { name: 'LGHT', url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', attribution: '&copy; OpenStreetMap contributors &copy; CARTO', maxZoom: 18 },
  { name: 'GEOPT', url: 'https://data.geopf.fr/wmts?REQUEST=GetTile&SERVICE=WMTS&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', attribution: '&copy; Geoportail France', maxZoom: 20 },
  { name: 'TOPO', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap contributors, SRTM | &copy; OpenTopoMap (CC-BY-SA)', maxZoom: 17 },
  { name: 'OSM', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 },
  { name: 'WMT:HIK', url: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap contributors | &copy; Waymarked Trails (CC-BY-SA)', maxZoom: 18 },
  { name: 'WMT:SLP', url: 'https://tile.waymarkedtrails.org/slopes/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap contributors | &copy; Waymarked Trails (CC-BY-SA)', maxZoom: 18 },
  { name: 'WMT:RID', url: 'https://tile.waymarkedtrails.org/riding/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap contributors | &copy; Waymarked Trails (CC-BY-SA)', maxZoom: 18 },
] as const;
