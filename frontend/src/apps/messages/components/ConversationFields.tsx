import { useId, type ReactNode } from "react";
import Input from "../../../components/Input";
import Button from "../../../ui/Button";

const DEFAULT_COLOR = "#38bdf8";

/** Name, description and color, shared by the create and edit forms of channels and groups. */
export default function ConversationFields({ noun, name, onNameChange, description, onDescriptionChange, color, onColorChange, autoFocus = false, children }: {
  noun: "Channel" | "Group";
  name: string;
  onNameChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  color: string | null;
  /** Receives null for the default color. */
  onColorChange: (value: string | null) => void;
  autoFocus?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const labelClass = "block text-xs font-medium text-gray-200";
  return <div className="space-y-4">
    <div className="space-y-2">
      <label htmlFor={`${id}-name`} className={labelClass}>{noun} name</label>
      <Input id={`${id}-name`} autoFocus={autoFocus} value={name} onChange={(event) => onNameChange(event.target.value)} />
    </div>
    <div className="space-y-2">
      <label htmlFor={`${id}-description`} className={labelClass}>Description</label>
      <textarea id={`${id}-description`} rows={3} value={description} onChange={(event) => onDescriptionChange(event.target.value)}
        className="w-full resize-none rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-sm text-white outline-none transition focus:ring-2 focus:ring-white/30" />
    </div>
    <div className="flex items-center gap-3">
      <label htmlFor={`${id}-color`} className={labelClass}>Color</label>
      <input id={`${id}-color`} type="color" value={color ?? DEFAULT_COLOR} onChange={(event) => onColorChange(event.target.value)}
        className="h-7 w-10 cursor-pointer rounded border border-white/15 bg-transparent p-0.5" />
      {color && <Button size="sm" variant="secondary" onClick={() => onColorChange(null)}>Default</Button>}
    </div>
    {children}
  </div>;
}
