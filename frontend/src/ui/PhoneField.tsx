import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { useId } from 'react';
import Input from '../components/Input';

export default function PhoneField({ value, onChange, label = 'Phone', country = 'FR' }: {
  value: string; onChange: (value: string) => void; label?: string; country?: CountryCode;
}) {
  const id = useId();
  const phone = parsePhoneNumberFromString(value, country);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-xs text-gray-300">{label}</label>
      <Input id={id} type="tel" autoComplete="tel" placeholder="+33 6 12 34 56 78" value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => { if (phone?.isValid()) onChange(phone.number); }}
        aria-describedby={`${id}-help`} aria-invalid={!!value && !phone?.isValid()} />
      <p id={`${id}-help`} className={`text-xs ${value && !phone?.isValid() ? 'text-amber-300' : 'text-gray-500'}`}>
        {value ? phone?.isValid() ? phone.formatInternational() : 'Check the number and its international dialing code.' : `International format recommended. Default country for local numbers: ${country}.`}
      </p>
    </div>
  );
}
