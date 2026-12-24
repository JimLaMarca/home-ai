/**
 * Writes a phone number the way Messages needs it, like "+12075550123". A number without a country
 * code counts as a US one. An email address works too, for people who use iMessage with theirs.
 *
 * @returns null if it's neither
 */
export function cleanTextAddress(text: string): string | null {
  const address = text.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return address;
  if (!/^\+?[\d\s().-]+$/.test(address)) return null;
  const digits = address.replace(/\D/g, "");
  if (address.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  return digits.length === 11 && digits.startsWith("1") ? `+${digits}` : null;
}
