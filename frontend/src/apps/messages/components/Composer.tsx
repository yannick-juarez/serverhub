import { useLayoutEffect, useRef, type ReactNode } from "react";
import { HiOutlinePaperAirplane, HiOutlinePaperClip, HiOutlineXMark } from "react-icons/hi2";
import Badge from "../../../ui/Badge";
import Button from "../../../ui/Button";
import Checkbox from "../../../ui/Checkbox";
import ShortcutKey from "../../../ui/ShortcutKey";

const MAX_HEIGHT = 192;

/** Message field that grows with the text, over its own bar: attachments and "Return to send" on the left, send on the right. */
export default function Composer({ value, onChange, files, onAddFiles, onRemoveFile, onSend, sending, disabled, returnToSend, onReturnToSendChange, returnToSendDisabled, placeholder, children }: {
  value: string;
  onChange: (value: string) => void;
  files: File[];
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onSend: () => void;
  sending: boolean;
  /** No conversation to write in. */
  disabled: boolean;
  returnToSend: boolean;
  onReturnToSendChange: (value: boolean) => void;
  returnToSendDisabled: boolean;
  placeholder: string;
  /** Shown under the field, e.g. an error. */
  children?: ReactNode;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_HEIGHT)}px`;
    textarea.style.overflowY = textarea.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, [value]);

  return (
    <div className="shrink-0 border-t border-white/10 px-3 py-3">
      <div className="rounded-xl border border-white/15 bg-white/5 p-2 transition focus-within:border-white/30">
        <textarea ref={textareaRef} rows={2} value={value} readOnly={sending} disabled={disabled} aria-label={placeholder} placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (!returnToSend || event.key !== "Enter" || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
            if (event.altKey && !event.shiftKey) {
              event.preventDefault();
              const input = event.currentTarget;
              input.setRangeText("\n", input.selectionStart, input.selectionEnd, "end");
              onChange(input.value);
            } else if (!event.altKey && !event.shiftKey) {
              event.preventDefault();
              if (!event.repeat) onSend();
            }
          }}
          className="block w-full resize-none bg-transparent px-2 py-1 text-sm leading-6 text-gray-100 outline-none placeholder:text-gray-500 read-only:opacity-60" />
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 px-2 py-1">
            {files.map((file, index) => (
              <Badge key={`${file.name}-${index}`} className="max-w-full">
                <HiOutlinePaperClip aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{file.name}</span>
                <button type="button" disabled={sending} aria-label={`Remove ${file.name}`} onClick={() => onRemoveFile(index)}
                  className="rounded text-gray-400 transition hover:text-white">
                  <HiOutlineXMark className="h-3.5 w-3.5" />
                </button>
              </Badge>
            ))}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <input ref={fileInputRef} type="file" multiple className="hidden"
            onChange={(event) => {
              const selected = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              onAddFiles(selected);
            }} />
          <Button size="sm" variant="secondary" disabled={sending || disabled} onClick={() => fileInputRef.current?.click()}>
            <HiOutlinePaperClip aria-hidden="true" className="h-3.5 w-3.5" /> Attach
          </Button>
          <Checkbox label="Return to send" className="!items-center !gap-2 [&>input]:mt-0" checked={returnToSend} disabled={returnToSendDisabled}
            onChange={(event) => onReturnToSendChange(event.target.checked)} />
          <Button size="sm" className="ml-auto" onClick={onSend} loading={sending} disabled={disabled || (!value.trim() && !files.length)}
            aria-keyshortcuts={returnToSend ? "Enter" : undefined}>
            Send <HiOutlinePaperAirplane aria-hidden="true" className="h-3.5 w-3.5" /> {returnToSend && <ShortcutKey>↵</ShortcutKey>}
          </Button>
        </div>
      </div>
      {children}
    </div>
  );
}
