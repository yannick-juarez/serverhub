import { asText, cell, type Row } from './graphs.engine';

/** The whole row as text, one "column: value" per line, empty ones left out. */
export const rowText = (row: Row): string =>
  Object.entries(row).map(([key, value]) => [key, asText(value).trim()] as const).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`).join('\n');

/**
 * Fills the holes of a template with one row: `{column}`, `{column.path}` inside an object, `{row}` for all of it.
 * Done in one pass: braces inside a value stay as they are.
 */
export const fill = (template: string, row: Row): string => template.replace(/\{([^{}]+)\}/g, (_, hole: string) => {
  const name = hole.trim();
  return name === 'row' && !('row' in row) ? rowText(row) : asText(cell(row, name));
}).trim();
