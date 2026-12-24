import { isSameName } from "./job.ts";

export type Person = { name: string; address: string };

/**
 * Reads the people that jobs may text, from HOME_AI_TEXT_PEOPLE ("Jim=207-555-0123, Dani=...").
 * Nobody else can get a text, whatever the model says.
 *
 * @throws if an entry isn't a name with a phone number or email. The message leaves out the number.
 */
export function parsePeople(setting: string): Person[] {
  const entries = setting
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.map((entry) => {
    const [name = "", ...rest] = entry.split("=");
    const address = cleanAddress(rest.join("="));
    if (!name.trim() || !address) {
      throw new Error(
        `HOME_AI_TEXT_PEOPLE should look like "Jim=207-555-0123, Dani=207-555-0124". Check the entry that starts with "${name.trim().slice(0, 12)}".`,
      );
    }
    return { name: name.trim(), address };
  });
}

/**
 * The people jobs may text. A mistake in the setting turns texting off instead of stopping home-ai.
 */
export function readPeople(setting: string): Person[] {
  try {
    return parsePeople(setting);
  } catch (error) {
    console.error(`[jobs] ${(error as Error).message} No texts go out until that's fixed.`);
    return [];
  }
}

/**
 * Writes a phone number the way Messages needs it, like "+12075550123". A number without a country
 * code counts as a US one.
 *
 * @returns null if it's not a phone number or an email address
 */
function cleanAddress(text: string): string | null {
  const address = text.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return address;
  if (!/^\+?[\d\s().-]+$/.test(address)) return null;
  const digits = address.replace(/\D/g, "");
  if (address.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  return digits.length === 11 && digits.startsWith("1") ? `+${digits}` : null;
}

export function findPerson(people: Person[], name: string): Person | undefined {
  return people.find((person) => isSameName(person.name, name));
}
