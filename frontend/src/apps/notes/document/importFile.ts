import { generateJSON } from '@tiptap/core';
import { documentExtensions } from './extensions';
import { bytesFromDataUrl, preparePicture } from './files';
import { documentFromMarkdown, documentFromText, emptyDocument, type ContentNode, type NoteDocument } from './model';


const MAX_FILE = 30 * 1024 * 1024;

const fromHtml = (html: string): NoteDocument => {
  const content = generateJSON(html, documentExtensions()) as ContentNode;
  return { ...emptyDocument(), content: content.content?.length ? content : emptyDocument().content };
};

/** Opens a Word, Markdown, HTML or text file as a new document. `notes` tells what could not be kept. */
export async function importFile(file: File): Promise<{ document: NoteDocument; notes: string[] }> {
  if (file.size > MAX_FILE) throw new Error('This file is too large (30 MB maximum).');
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const title = file.name.replace(/\.[^.]+$/, '').slice(0, 200);
  const notes: string[] = [];
  let document: NoteDocument;
  if (extension === 'docx') {
    const { default: mammoth } = await import('mammoth');
    const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
      styleMap: ["p[style-name='Title'] => p.doc-title:fresh", "p[style-name='Subtitle'] => p.doc-subtitle:fresh", 'u => u', 'strike => s', "br[type='page'] => hr.doc-page-break"],
      convertImage: mammoth.images.imgElement(async (image) => {
        const source = `data:${image.contentType};base64,${await image.read('base64')}`;
        try {
          const data = bytesFromDataUrl(source)!;
          return { src: await preparePicture(new Blob([data.bytes as BlobPart], { type: data.type })) };
        } catch {
          notes.push('A picture in a format the browser cannot open was left out.');
          return { src: '' };
        }
      }),
    }).catch(() => { throw new Error('This Word file could not be read. Is it a .docx file?'); });
    document = fromHtml(liftBlocks(result.value));
  } else if (extension === 'md' || extension === 'markdown') document = documentFromMarkdown(await file.text());
  else if (extension === 'html' || extension === 'htm') document = fromHtml(await file.text());
  else if (extension === 'txt') document = documentFromText(await file.text());
  else throw new Error('Choose a Word (.docx), Markdown, HTML or text file. Older .doc files must be saved as .docx first.');
  return { document: { ...document, title }, notes: [...new Set(notes)] };
}

/** Word puts pictures and page breaks inside paragraphs; here they stand between them. */
function liftBlocks(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  body.querySelectorAll('hr.doc-page-break').forEach((rule) => {
    const mark = body.ownerDocument.createElement('div');
    mark.setAttribute('data-page-break', '');
    rule.replaceWith(mark);
  });
  body.querySelectorAll('p > img, p > div[data-page-break], h1 > img, h2 > img, h3 > img, p > a > img').forEach((element) => {
    const parent = element.closest('p, h1, h2, h3')!;
    const after = parent.cloneNode(false) as HTMLElement;
    const holder = element.parentElement === parent ? element : element.parentElement!;
    while (holder.nextSibling) after.append(holder.nextSibling);
    parent.after(element, ...(after.textContent?.trim() || after.querySelector('img, div') ? [after] : []));
    if (!parent.textContent?.trim() && !parent.querySelector('img')) parent.remove();
  });
  return body.innerHTML;
}
