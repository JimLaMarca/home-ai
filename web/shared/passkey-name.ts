/**
 * What this device calls signing in with a passkey. Most people know "Face ID", and hardly anyone knows "passkey".
 */
export function getPasskeyName(): string {
  if (/iPhone/.test(navigator.userAgent)) return "Face ID";
  if (/Macintosh/.test(navigator.userAgent)) return "Touch ID"; // iPads say they're Macs, and most have Touch ID
  return "a passkey";
}
