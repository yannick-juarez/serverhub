import { useState, type ComponentPropsWithRef } from 'react';
import { HiOutlineEye, HiOutlineEyeSlash } from 'react-icons/hi2';

type PasswordFieldProps = Omit<ComponentPropsWithRef<'input'>, 'type' | 'className'> & {
  /** Classes of the wrapper: margins, grid placement, width. */
  className?: string;
  /** Classes of the input itself; defaults to the ui-library field look. */
  inputClassName?: string;
  /** What the hidden value is, for the toggle's label: "password", "API key"… */
  noun?: string;
};

const defaultInputClass = 'w-full rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-white/60 focus:outline-none focus:ring-2 focus:ring-white/30 transition';

export default function PasswordField({ className = '', inputClassName = defaultInputClass, noun = 'password', disabled, ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const label = `${visible ? 'Hide' : 'Show'} ${noun}`;
  return <div className={`relative [&>input]:pr-9 ${className}`}>
    <input {...props} type={visible ? 'text' : 'password'} disabled={disabled} className={inputClassName} />
    <button type="button" disabled={disabled} onClick={() => setVisible((value) => !value)}
      aria-label={label} aria-pressed={visible} title={label}
      className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-white/50 transition hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/30 disabled:pointer-events-none disabled:opacity-40">
      {visible ? <HiOutlineEyeSlash aria-hidden="true" className="h-4 w-4" /> : <HiOutlineEye aria-hidden="true" className="h-4 w-4" />}
    </button>
  </div>;
}
