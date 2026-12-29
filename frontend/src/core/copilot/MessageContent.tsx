import { useState, type ReactNode } from "react";
import { LuCheck, LuCopy } from "react-icons/lu";
import { copyText } from "../../ui/clipboard";

/** Inline Markdown: `code`, **bold**, *italic* and [links](https://…). Rendered as React nodes, never as HTML. */
function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${keyPrefix}-${match.index}`;
    const token = match[0];
    if (match[1]) nodes.push(<code key={key} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em] text-amber-100">{token.slice(1, -1)}</code>);
    else if (match[2]) nodes.push(<strong key={key} className="font-semibold text-white">{token.slice(2, -2)}</strong>);
    else if (match[3]) nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    else if (match[4]) {
      const label = token.slice(1, token.indexOf("]("));
      nodes.push(<a key={key} href={match[5]} target="_blank" rel="noreferrer noopener" className="text-sky-300 underline underline-offset-2">{label}</a>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="group/code my-2 overflow-hidden rounded-lg border border-white/10 bg-black/60">
    <div className="flex items-center justify-between border-b border-white/10 px-3 py-1 text-[10px] uppercase tracking-wide text-slate-500">
      <span>{language || "code"}</span>
      <button type="button" className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
        aria-label="Copy code" onClick={() => { void copyText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }); }}>
        {copied ? <LuCheck /> : <LuCopy />}{copied ? "Copied" : "Copy"}
      </button>
    </div>
    <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-slate-100"><code>{code}</code></pre>
  </div>;
}

/** Light Markdown for model answers: fenced code, headings, lists, quotes and inline styles. */
export default function MessageContent({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  let index = 0;
  let paragraph: string[] = [];
  const flush = () => {
    if (!paragraph.length) return;
    const key = `p-${index}-${blocks.length}`;
    blocks.push(<p key={key} className="my-1.5 whitespace-pre-wrap">{inline(paragraph.join("\n"), key)}</p>);
    paragraph = [];
  };
  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*```(\S*)/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) code.push(lines[index++]);
      index += 1; // closing fence (absent while streaming)
      blocks.push(<CodeBlock key={`code-${index}`} language={fence[1]} code={code.join("\n")} />);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const key = `h-${index}`;
      blocks.push(<p key={key} className={`mb-1 mt-3 font-semibold text-white ${heading[1].length <= 2 ? "text-base" : "text-sm"}`}>{inline(heading[2], key)}</p>);
      index += 1;
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (index < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[index])) items.push(lines[index++].replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
      const key = `l-${index}`;
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={key} className={`my-1.5 space-y-0.5 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
        {items.map((item, itemIndex) => <li key={itemIndex}>{inline(item, `${key}-${itemIndex}`)}</li>)}
      </List>);
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) quote.push(lines[index++].replace(/^>\s?/, ""));
      const key = `q-${index}`;
      blocks.push(<blockquote key={key} className="my-1.5 whitespace-pre-wrap border-l-2 border-white/20 pl-3 text-slate-300">{inline(quote.join("\n"), key)}</blockquote>);
      continue;
    }
    if (!line.trim()) flush();
    else paragraph.push(line);
    index += 1;
  }
  flush();
  return <div className="break-words text-sm leading-relaxed text-slate-200">{blocks}</div>;
}
