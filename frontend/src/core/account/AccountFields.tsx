import { useId, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { HiOutlineCamera, HiOutlineTrash } from "react-icons/hi2";
import Button from "../../ui/Button";
import PasswordField from "../../ui/PasswordField";
import { UserAvatar } from "../../ui/Users";
import { fieldClass, labelClass } from "../environments/EnvironmentFields";
import { avatarFromFile } from "./avatarImage";

/** Same limits as the server. */
export const PROFILE_LIMITS = { fullName: 120, displayName: 60, title: 80, email: 200 } as const;
export const MIN_PASSWORD = 8;

type TextFieldProps = Omit<ComponentPropsWithRef<"input">, "className"> & { label: string; hint?: ReactNode; className?: string };

export function TextField({ label, hint, className = "", ...props }: TextFieldProps) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className={labelClass}>{label}{hint ? <span className="font-normal text-gray-500"> {hint}</span> : null}</span>
      <input {...props} className={fieldClass} />
    </label>
  );
}

export type Identity = { fullName: string; displayName: string; title: string };

export function IdentityFields({ value, onChange, autoFocus, required = true }: { value: Identity; onChange: (patch: Partial<Identity>) => void; autoFocus?: boolean; required?: boolean }) {
  return <>
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="Full name" required={required} autoFocus={autoFocus} autoComplete="name" maxLength={PROFILE_LIMITS.fullName} value={value.fullName}
        onChange={(event) => onChange({ fullName: event.target.value })} />
      <TextField label="Display name" hint="(optional)" autoComplete="nickname" maxLength={PROFILE_LIMITS.displayName} value={value.displayName}
        onChange={(event) => onChange({ displayName: event.target.value })} />
    </div>
    <TextField label="Title" hint="(optional)" autoComplete="organization-title" maxLength={PROFILE_LIMITS.title} value={value.title}
      onChange={(event) => onChange({ title: event.target.value })} />
  </>;
}

export function NewPasswordField({ label = "Password", value, onChange, autoFocus }: { label?: string; value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label} <span className="font-normal text-gray-500">({MIN_PASSWORD} characters or more)</span></label>
      <PasswordField id={id} required autoFocus={autoFocus} minLength={MIN_PASSWORD} maxLength={72} autoComplete="new-password" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

/** `photo` is what is shown now; `onChange` receives the picture ready to be sent (a data URL), or null to remove it. */
export function AvatarField({ name, photo, onChange, busy }: { name: string; photo: string | undefined; onChange: (image: string | null) => void; busy?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try { onChange(await avatarFromFile(file)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "This image could not be read."); }
  };

  return (
    <div>
      <div className={`flex items-center gap-4 rounded-lg border border-dashed p-3 transition ${over ? "border-white/60 bg-white/10" : "border-white/15"}`}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void read(event.dataTransfer.files[0]); }}>
        <UserAvatar name={name || "?"} photo={photo} size="xl" />
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => inputRef.current?.click()}><HiOutlineCamera className="h-3.5 w-3.5" />{photo ? "Change photo" : "Choose a photo"}</Button>
            {photo ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setError(""); onChange(null); }}><HiOutlineTrash className="h-3.5 w-3.5" />Remove</Button> : null}
          </div>
          <p className="text-xs leading-relaxed text-gray-400">Or drop an image here. It is cropped to a square.</p>
        </div>
        <input ref={inputRef} type="file" accept="image/*" hidden aria-label="Photo" onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ""; }} />
      </div>
      {error ? <p role="alert" className="mt-2 text-xs text-red-300">{error}</p> : null}
    </div>
  );
}
