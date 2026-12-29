import type { ApiAuth } from "../../api/apis";

/** Settings of well-known APIs, to start from in the REST API editor. */
export const apiPresets: { id: string; label: string; note: string; values: { name: string; baseUrl: string; auth: ApiAuth; authName: string; testPath: string; interval: string } }[] = [
  {
    id: "adsb-lol", label: "adsb.lol (aircraft)", note: "Live aircraft positions (ADS-B), open and without a key: 500 requests a day per address (more with a free key). One request per second at most.",
    values: { name: "adsb.lol", baseUrl: "https://api.adsb.lol", auth: "none", authName: "", testPath: "/v2/mil", interval: "1" },
  },
  {
    id: "hexdb", label: "hexdb.io (aircraft photos)", note: "Registration, type, owner and photo of an aircraft from its ICAO hex code. Free without a key for private use; a public app needs a plan.",
    values: { name: "hexdb.io", baseUrl: "https://hexdb.io", auth: "none", authName: "", testPath: "/api/v2/aircraft/4010EE", interval: "0.2" },
  },
  {
    id: "opensky", label: "OpenSky (flight paths)", note: "Path of the flight under way of an aircraft, from its ICAO hex code. For research and non-commercial use; without an account, a limited number of requests a day.",
    values: { name: "OpenSky", baseUrl: "https://opensky-network.org", auth: "none", authName: "", testPath: "/api/states/all?icao24=3c4b26", interval: "1" },
  },
  {
    id: "digitraffic", label: "Digitraffic (ships)", note: "Live ship positions (AIS) around Finland and the northern Baltic Sea, open and without a key: 60 requests a minute. Source: Fintraffic / digitraffic.fi, license CC 4.0 BY.",
    values: { name: "Digitraffic", baseUrl: "https://meri.digitraffic.fi", auth: "none", authName: "", testPath: "/api/ais/v1/locations", interval: "1" },
  },
  {
    id: "wikidata", label: "Wikidata (ship photos, ports)", note: "Open database asked in SPARQL, without a key: which photo shows a ship (by IMO or MMSI number), where a port is (by UN/LOCODE). Licence CC0. Many requests in a row are refused for two minutes.",
    values: { name: "Wikidata", baseUrl: "https://query.wikidata.org", auth: "none", authName: "", testPath: "/sparql?format=json&query=ASK%20%7B%7D", interval: "1.5" },
  },
  {
    id: "commons", label: "Wikimedia Commons (photos)", note: "Addresses, authors and licences of the photos of Wikimedia Commons, without a key.",
    values: { name: "Wikimedia Commons", baseUrl: "https://commons.wikimedia.org", auth: "none", authName: "", testPath: "/w/api.php?action=query&format=json&meta=siteinfo", interval: "0.5" },
  },
];

export const headersToText = (headers: Record<string, string>) => Object.entries(headers).map(([name, value]) => `${name}: ${value}`).join("\n");
export function headersFromText(text: string): Record<string, string> {
  return Object.fromEntries(text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const separator = line.indexOf(":");
    if (separator < 1) throw new Error(`Headers: write one “Name: value” per line (“${line.slice(0, 40)}”).`);
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
  }));
}
