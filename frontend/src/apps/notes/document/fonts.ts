import type { ContentNode } from './model';
import '@fontsource/carlito/400.css'; import '@fontsource/carlito/400-italic.css'; import '@fontsource/carlito/700.css'; import '@fontsource/carlito/700-italic.css';
import '@fontsource/arimo/400.css'; import '@fontsource/arimo/400-italic.css'; import '@fontsource/arimo/700.css'; import '@fontsource/arimo/700-italic.css';
import '@fontsource/tinos/400.css'; import '@fontsource/tinos/400-italic.css'; import '@fontsource/tinos/700.css'; import '@fontsource/tinos/700-italic.css';
import '@fontsource/caladea/400.css'; import '@fontsource/caladea/400-italic.css'; import '@fontsource/caladea/700.css'; import '@fontsource/caladea/700-italic.css';
import '@fontsource/lora/400.css'; import '@fontsource/lora/400-italic.css'; import '@fontsource/lora/700.css'; import '@fontsource/lora/700-italic.css';
import '@fontsource/inter/400.css'; import '@fontsource/inter/400-italic.css'; import '@fontsource/inter/700.css'; import '@fontsource/inter/700-italic.css';
import '@fontsource/cousine/400.css'; import '@fontsource/cousine/400-italic.css'; import '@fontsource/cousine/700.css'; import '@fontsource/cousine/700-italic.css';

/**
 * Fonts of the documents. They ship with the app, so a document looks the same on every device and in its PDF.
 * Several are free twins of the Office fonts, with the same letter widths: Word files use the Office name (`word`).
 */
export type DocumentFont = { family: string; word: string; hint: string };
export const FONTS: DocumentFont[] = [
  { family: 'Carlito', word: 'Calibri', hint: 'Matches Calibri' },
  { family: 'Arimo', word: 'Arial', hint: 'Matches Arial' },
  { family: 'Tinos', word: 'Times New Roman', hint: 'Matches Times New Roman' },
  { family: 'Caladea', word: 'Cambria', hint: 'Matches Cambria' },
  { family: 'Lora', word: 'Lora', hint: 'Serif for reading' },
  { family: 'Inter', word: 'Inter', hint: 'Modern sans serif' },
  { family: 'Cousine', word: 'Courier New', hint: 'Matches Courier New' },
];
export const DEFAULT_FONT = 'Carlito';
export const MONO_FONT = 'Cousine';
/** Points. */
export const DEFAULT_SIZE = 11;
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];

const SAME_FONT: Record<string, string> = {
  calibri: 'Carlito', carlito: 'Carlito', arial: 'Arimo', helvetica: 'Arimo', 'helvetica neue': 'Arimo', arimo: 'Arimo', 'liberation sans': 'Arimo',
  'times new roman': 'Tinos', times: 'Tinos', tinos: 'Tinos', 'liberation serif': 'Tinos', cambria: 'Caladea', caladea: 'Caladea',
  georgia: 'Lora', lora: 'Lora', inter: 'Inter', 'courier new': 'Cousine', courier: 'Cousine', consolas: 'Cousine', monospace: 'Cousine', cousine: 'Cousine',
};
/** The document font for a CSS font list (pasted text, computed styles), or null when none matches. */
export function matchFont(fontFamily: string | null | undefined): string | null {
  for (const name of (fontFamily ?? '').split(',')) {
    const match = SAME_FONT[name.trim().replace(/^["']|["']$/g, '').toLowerCase()];
    if (match) return match;
  }
  return null;
}
export const wordFont = (family: string): string => FONTS.find((font) => font.family === family)?.word ?? family;

/** The font files, for PDF exports. WOFF: the PDF library cannot cut subsets out of WOFF2 files. */
export const FONT_FILES = import.meta.glob<string>(
  '/node_modules/@fontsource/{carlito,arimo,tinos,caladea,lora,inter,cousine}/files/*-{latin,latin-ext,greek,cyrillic,vietnamese}-{400,700}-{normal,italic}.woff',
  { query: '?url', import: 'default', eager: true },
);

/** Loads the fonts a document uses before it is measured. */
export function fontFamiliesOf(node: ContentNode, families = new Set([DEFAULT_FONT])): Set<string> {
  for (const mark of node.marks ?? []) {
    const family = mark.type === 'code' ? MONO_FONT : matchFont(mark.attrs?.fontFamily as string | undefined);
    if (family) families.add(family);
  }
  if (node.type === 'codeBlock') families.add(MONO_FONT);
  node.content?.forEach((child) => fontFamiliesOf(child, families));
  return families;
}
