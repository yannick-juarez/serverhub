import type { Address } from "../../api/mail";
import { environmentStorage } from "../../core/environments/storage";

/** A message as the reading pane and the composer see it, whether it comes from IMAP or from a graph's rows. */
export type ViewMessage = {
  id: string; subject: string; date: string;
  from: Address[]; to: Address[]; cc: Address[]; replyTo: Address[];
  html: string | null; text: string;
  seen: boolean; flagged: boolean; answered: boolean;
  messageId: string; references: string[];
  attachments: { index: number; filename: string; contentType: string; size: number; inline: boolean }[];
  /** Attachment names only (graph rows): nothing to download. */
  attachmentNames: string[];
  tags: string[];
  listUnsubscribe: string | null;
  /** Where the original lives on the server (replies flag it Answered). */
  origin: { accountId: string; folder: string; uid: number } | null;
};

export const addressText = (address: Address | null | undefined): string => !address ? "" : address.name || address.address;
export const addressFull = (address: Address): string => address.name && address.address ? `${address.name} <${address.address}>` : address.address || address.name;
export const addressList = (items: Address[]): string => items.map(addressFull).join(", ");

/** Today: the time; this year: day and month; before: the full date. */
export function listDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  if (now.getTime() - date.getTime() < 6 * 86_400_000) return date.toLocaleDateString(undefined, { weekday: "short" });
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return date.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
}
export function fullDate(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
}
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const escapeHtml = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text as HTML: paragraphs kept, links clickable. */
export function textToHtml(text: string): string {
  return escapeHtml(text).replace(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g, '<a href="$1">$1</a>').replace(/\r?\n/g, "<br>");
}
export function htmlToText(html: string): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  document.querySelectorAll("style, script, head, title").forEach((node) => node.remove());
  document.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  document.querySelectorAll("p, div, li, tr, h1, h2, h3, h4, blockquote").forEach((node) => node.append("\n"));
  return (document.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Remote content (http images, backgrounds, fonts) in a message: blocked until the reader allows it. */
export const hasRemoteContent = (html: string): boolean => /<img[^>]+src\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html)
  || /background\s*=\s*["']?\s*https?:/i.test(html);

/**
 * The document of the reading pane's iframe. The iframe is sandboxed without scripts; a Content-Security-Policy
 * also blocks every network request (tracking pixels…) until remote content is allowed. Links open in a new tab.
 */
export function messageDocument(html: string, allowRemote: boolean): string {
  const remote = allowRemote ? " https: http:" : "";
  const csp = `default-src 'none'; img-src data: blob:${remote}; style-src 'unsafe-inline'${remote}; font-src data:${remote}; media-src data:${remote}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">
<meta name="referrer" content="no-referrer">
<style>
html,body{margin:0;padding:0;background:#fff;}
body{padding:20px 24px;color:#1f2937;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-wrap:anywhere;word-break:break-word;}
img{max-width:100%;height:auto;}
table{max-width:100%;}
pre{white-space:pre-wrap;}
a{color:#2563eb;}
blockquote{margin:0 0 0 .8ex;border-left:3px solid #d1d5db;padding-left:1ex;color:#4b5563;}
</style></head><body>${html}</body></html>`;
}

/** The original's HTML without what does not belong in a quote (document head, scripts). */
function quotableHtml(html: string): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  document.querySelectorAll("script, head, title, meta, link, iframe, object, embed").forEach((node) => node.remove());
  return document.body.innerHTML;
}

export type ComposeMode = "new" | "reply" | "replyAll" | "forward";
export const subjectFor = (mode: ComposeMode, subject: string): string => {
  const base = subject.trim() || "(no subject)";
  if (mode === "reply" || mode === "replyAll") return /^(re|aw|sv|réf?)\s*:/i.test(base) ? base : `Re: ${base}`;
  if (mode === "forward") return /^(fwd?|tr)\s*:/i.test(base) ? base : `Fwd: ${base}`;
  return "";
};

/** The quoted original appended below a reply or forward, as HTML and as text. */
export function quoteOf(mode: ComposeMode, message: ViewMessage): { html: string; text: string } {
  const sender = message.from[0];
  const original = message.html ? quotableHtml(message.html) : textToHtml(message.text);
  if (mode === "forward") {
    const lines: [string, string][] = [["From", addressList(message.from)], ["Date", fullDate(message.date)], ["Subject", message.subject], ["To", addressList(message.to)]];
    if (message.cc.length) lines.push(["Cc", addressList(message.cc)]);
    const header = lines.filter(([, value]) => value);
    return {
      html: `<div>---------- Forwarded message ----------<br>${header.map(([key, value]) => `${key}: ${escapeHtml(value)}`).join("<br>")}</div><br>${original}`,
      text: `---------- Forwarded message ----------\n${header.map(([key, value]) => `${key}: ${value}`).join("\n")}\n\n${message.text || htmlToText(message.html ?? "")}`,
    };
  }
  const intro = `On ${fullDate(message.date)}, ${sender ? addressFull(sender) : "the sender"} wrote:`;
  const text = (message.text || htmlToText(message.html ?? "")).split(/\r?\n/).map((line) => `> ${line}`).join("\n");
  return {
    html: `<div>${escapeHtml(intro)}</div><blockquote style="margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex">${original}</blockquote>`,
    text: `${intro}\n${text}`,
  };
}

/** Recipients of a reply: the Reply-To (or sender); for "reply all", every other recipient too, without our own address. */
export function replyRecipients(mode: ComposeMode, message: ViewMessage, own: string): { to: string[]; cc: string[] } {
  const self = own.toLowerCase();
  const first = (message.replyTo.length ? message.replyTo : message.from).map(addressFull).filter(Boolean);
  if (mode === "reply") return { to: first, cc: [] };
  if (mode !== "replyAll") return { to: [], cc: [] };
  const seen = new Set([self, ...(message.replyTo.length ? message.replyTo : message.from).map((item) => item.address.toLowerCase())]);
  const others = (items: Address[]) => items.filter((item) => item.address && !seen.has(item.address.toLowerCase()) && (seen.add(item.address.toLowerCase()), true)).map(addressFull);
  return { to: [...first, ...others(message.to)], cc: others(message.cc) };
}

/** Senders whose remote images are always shown, remembered in this browser. */
const TRUSTED_KEY = "serverhub.mail.trustedSenders";
export function trustedSenders(): Set<string> {
  try { return new Set(JSON.parse(environmentStorage.getItem(TRUSTED_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
export function trustSender(address: string): void {
  const list = trustedSenders();
  list.add(address.toLowerCase());
  environmentStorage.setItem(TRUSTED_KEY, JSON.stringify([...list].slice(-500)));
}
