import sharp from 'sharp';

/**
 * The look of the emails Polarstar writes. Tables and inline styles: mail apps ignore most of CSS (Outlook has no
 * flexbox, rounded corners or margins on some blocks), and everything must read well with images blocked.
 */
export type EmailContent = {
  subject: string;
  /** Shown after the subject in the list of messages. */
  preview: string;
  title: string;
  text: string;
  /** A second paragraph written by someone, e.g. the description of an environment. */
  quote?: string;
  /** The picture or initial above the title. `image` is a complete address. */
  badge?: { name: string; color: string; image: string | null };
  details?: { label: string; value: string }[];
  action: string;
  link: string;
  note: string;
  /** Where the platform is, for its logo. */
  origin: string;
};

const FONT = "font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ');

/** Black or white, whichever reads better on the colour. */
function inkOn(color: string): string {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));
  return red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? '#111827' : '#ffffff';
}

function badgeHtml({ name, color, image }: NonNullable<EmailContent['badge']>): string {
  const fill = /^#[0-9a-f]{6}$/i.test(color) ? color : '#111827';
  if (image) return `<img src="${escapeHtml(image)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border-radius:14px;object-fit:cover">`;
  const initial = escapeHtml([...name.trim()][0]?.toUpperCase() ?? '?');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="56" height="56" align="center" valign="middle" bgcolor="${fill}" style="width:56px;height:56px;border-radius:14px;background:${fill};color:${inkOn(fill)};${FONT}font-size:24px;font-weight:700;line-height:56px">${initial}</td></tr></table>`;
}

function detailsHtml(details: NonNullable<EmailContent['details']>): string {
  const rows = details.map(({ label, value }, index) => {
    const line = index ? 'border-top:1px solid #e5e7eb;' : '';
    // One above the other: side by side, an email address does not fit on a phone.
    return `<tr><td style="${line}${FONT}padding:10px 16px;font-size:14px;line-height:21px;color:#111827;font-weight:600;word-break:break-word"><span style="font-size:12px;line-height:18px;font-weight:400;color:#6b7280">${escapeHtml(label)}</span><br>${escapeHtml(value)}</td></tr>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;border:1px solid #e5e7eb;border-radius:12px;border-collapse:separate;background:#f9fafb">${rows}</table>`;
}

export function renderEmail(content: EmailContent): { subject: string; html: string; text: string } {
  const { preview, title, text, quote, badge, details, action, note, origin } = content;
  const subject = oneLine(content.subject);
  const link = escapeHtml(content.link);
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4f6" style="background:#f3f4f6"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td style="padding:0 4px 20px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td><img src="${escapeHtml(origin)}${LOGO_PATH}" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border-radius:9px"></td>
<td style="${FONT}padding-left:10px;font-size:16px;font-weight:700;color:#111827">Polarstar</td>
</tr></table></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:18px;padding:32px 28px">
${badge ? `<div style="padding-bottom:20px">${badgeHtml(badge)}</div>` : ''}
<h1 style="${FONT}margin:0;font-size:24px;line-height:31px;font-weight:700;color:#111827;word-break:break-word">${escapeHtml(title)}</h1>
<p style="${FONT}margin:12px 0 0;font-size:15px;line-height:24px;color:#374151">${escapeHtml(text)}</p>
${quote ? `<p style="${FONT}margin:16px 0 0;padding-left:14px;border-left:3px solid #e5e7eb;font-size:14px;line-height:22px;color:#4b5563">${escapeHtml(quote).replace(/\r?\n/g, '<br>')}</p>` : ''}
${details?.length ? detailsHtml(details) : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px"><tr><td align="center" bgcolor="#111827" style="background:#111827;border-radius:12px"><a href="${link}" style="${FONT}display:block;padding:14px 20px;font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(action)}</a></td></tr></table>
<p style="${FONT}margin:20px 0 0;font-size:12px;line-height:19px;color:#6b7280">If the button does not work, open this address:<br><a href="${link}" style="color:#374151;word-break:break-all">${link}</a></p>
</td></tr>
<tr><td style="${FONT}padding:20px 8px 0;font-size:12px;line-height:19px;color:#6b7280;text-align:center">${escapeHtml(note)}</td></tr>
</table></td></tr></table></body></html>`;
  const plain = [
    title, text, quote, details?.map(({ label, value }) => `${label}: ${value}`).join('\n'), `${action}:\n${content.link}`, note,
  ].filter(Boolean).join('\n\n');
  return { subject, html, text: `${plain}\n` };
}

// ── The logo ─────────────────────────────────────────────────────────────────

/** Loaded by mail apps, without a session. A picture: they do not show SVG. */
export const LOGO_PATH = '/api/email-logo.png';

/** The mark of components/Polarstar.tsx, white on black so that it stands out in a dark mail app too. */
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" fill="#000"/>
<g stroke="#fff" stroke-linecap="round" stroke-width="9"><path d="M64 26V102"/><path d="M64 34V94" transform="rotate(66 64 64)"/><path d="M64 34V94" transform="rotate(-66 64 64)"/></g>
<g stroke="#fff" stroke-linecap="round" stroke-width="5" opacity=".6"><path d="M64 48V80" transform="rotate(38 64 64)"/><path d="M64 48V80" transform="rotate(-38 64 64)"/><path d="M64 48V80" transform="rotate(90 64 64)"/></g></svg>`;
let logo: Promise<Buffer> | undefined;
export const emailLogo = (): Promise<Buffer> => logo ??= sharp(Buffer.from(LOGO_SVG)).png().toBuffer();
