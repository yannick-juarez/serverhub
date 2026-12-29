/** Unique key node: gives every row an identifier of its own, for the nodes that match rows by key. */
import { createHash } from 'node:crypto';
import { asText, NodeError, type Row, type RowSet } from './graphs.engine';

export function addUniqueKeys(config: Record<string, unknown>, input: RowSet, warnings: string[]): RowSet {
  const mode = ['column', 'number'].includes(asText(config.mode)) ? asText(config.mode) : 'content';
  const target = asText(config.target).trim() || 'id';
  const source = mode === 'column' ? asText(config.column).trim() : '';
  if (mode === 'column' && !source) throw new NodeError('Choose the key column.');
  if (!input.rows.length && !input.columns.length) return input;
  if (source && !input.columns.includes(source)) throw new NodeError(`The key column "${source}" is not in the rows.`);
  // Compared without case: "ID" and "id" would both bind to the same field.
  const taken = input.columns.find((column) => column !== source && column.toLowerCase() === target.toLowerCase());
  if (taken) throw new NodeError(`The rows already have a "${taken}" column: use it as the key column, or name the new one differently.`);

  const contentKey = (row: Row) => createHash('sha1').update(JSON.stringify(input.columns.map((column) => row[column] ?? null))).digest('hex').slice(0, 16);
  const own = source ? input.rows.map((row) => asText(row[source]).trim()) : [];
  // Values of the key column are reserved, so a suffix added to a repeated key never takes one of them.
  const reserved = new Set(own);
  const used = new Set<string>();
  const repeats = new Map<string, number>();
  let empty = 0;
  let repeated = 0;
  const rows = input.rows.map((row, index) => {
    if (source && !own[index]) empty++;
    const base = mode === 'number' ? String(index + 1) : own[index] || contentKey(row);
    let key = base;
    if (used.has(base)) {
      repeated++;
      let count = repeats.get(base) ?? 1;
      do key = `${base}-${++count}`; while (used.has(key) || reserved.has(key));
      repeats.set(base, count);
    }
    used.add(key);
    return { ...row, [target]: key };
  });
  const count = (value: number, one: string, many: string) => `${value.toLocaleString('en')} ${value > 1 ? many : one}`;
  if (empty) warnings.push(`${count(empty, 'row has', 'rows have')} no "${source}": a key was generated.`);
  if (repeated && source) warnings.push(`${count(repeated, 'row repeats', 'rows repeat')} the "${source}" of another: a suffix (-2, -3…) was added.`);
  else if (repeated) warnings.push(`${count(repeated, 'row is', 'rows are')} identical to another: a suffix (-2, -3…) was added to the key.`);
  return { ...input, rows, columns: [target, ...input.columns.filter((column) => column !== target)] };
}
