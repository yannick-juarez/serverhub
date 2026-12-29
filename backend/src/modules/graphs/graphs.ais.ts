/** AIS, the radio ships announce themselves with: what its codes mean, and its values standing for "not available". */

const SPECIAL: Record<number, string> = {
  30: 'Fishing', 31: 'Towing', 32: 'Towing', 33: 'Dredging', 34: 'Diving', 35: 'Military', 36: 'Sailing', 37: 'Pleasure craft',
  50: 'Pilot', 51: 'Search and rescue', 52: 'Tug', 53: 'Port tender', 54: 'Anti-pollution', 55: 'Law enforcement', 58: 'Medical transport',
};
const TENS: Record<number, string> = { 2: 'Wing in ground', 4: 'High-speed craft', 6: 'Passenger', 7: 'Cargo', 8: 'Tanker', 9: 'Other' };
const COLORS: Record<string, string> = {
  Cargo: '#4ade80', Tanker: '#f87171', Passenger: '#60a5fa', 'High-speed craft': '#facc15', Fishing: '#fb923c', Sailing: '#e879f9', 'Pleasure craft': '#e879f9',
  Tug: '#22d3ee', Towing: '#22d3ee', Pilot: '#22d3ee', 'Port tender': '#22d3ee', Dredging: '#22d3ee', 'Search and rescue': '#fb7185', Military: '#a3a3a3', 'Law enforcement': '#a3a3a3',
};
const STATUSES = [
  'Under way using engine', 'At anchor', 'Not under command', 'Restricted manoeuvrability', 'Constrained by her draught', 'Moored', 'Aground', 'Fishing', 'Under way sailing',
];
STATUSES[11] = 'Towing astern';
STATUSES[12] = 'Pushing ahead or towing alongside';
STATUSES[14] = 'AIS-SART active';

const code = (text: string): number | null => /^\d{1,3}$/.test(text) ? Number(text) : null;

/** The name of a ship type code; a text that is no code is kept. */
export function shipType(text: string): string {
  const value = code(text);
  return value === null ? text : SPECIAL[value] ?? TENS[Math.floor(value / 10)] ?? '';
}
export const shipColor = (type: string): string => COLORS[type] ?? '#d1d5db';
export function navigationStatus(text: string): string {
  const value = code(text);
  return value === null ? text : STATUSES[value] ?? '';
}
/** 102.3 knots: speed not available. */
export const aisSpeed = (knots: number | null): number | null => knots === null || knots >= 102.3 ? null : knots;
/** The first direction available (course 360 and heading 511 are not). */
export const aisDirection = (values: (number | null)[]): number | null => values.find((value) => value !== null && value >= 0 && value < 360) ?? null;
