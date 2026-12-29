import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

export function formatPhone(value: string, country: CountryCode = 'FR'): string {
  const phone = parsePhoneNumberFromString(value, country);
  return phone?.isValid() ? phone.formatInternational() : value;
}
