import { cleanTextAddress } from "../../../src/auth/text-address.ts";
import type { UserStore } from "../../../src/auth/users.ts";
import { isSameName } from "./job.ts";

/**
 * Someone jobs may text.
 *
 * @property username their account, or null for someone who's only in HOME_AI_TEXT_PEOPLE
 */
export type Person = { name: string; address: string; username: string | null };

export type ListPeople = () => Promise<Person[]>;

/**
 * Finds the people jobs may text: every account with a phone number on the People page, and anyone else in
 * HOME_AI_TEXT_PEOPLE. Nobody else can get a text, whatever the model says.
 *
 * @param setting HOME_AI_TEXT_PEOPLE, like "Jim=207-555-0123, Dani=..."
 * @returns looks them up, so a number that was just added works right away
 */
export function createPeopleLister(users: UserStore, setting: string): ListPeople {
  const others = readPeopleSetting(setting);
  return async () => {
    const people = (await users.list()).flatMap(({ username, textAddress }) =>
      textAddress ? [{ name: capitalize(username), address: textAddress, username }] : [],
    );
    return [...people, ...others.filter((other) => !findPerson(people, other.name))];
  };
}

/**
 * @throws if an entry isn't a name with a phone number or email. The message leaves out the number.
 */
export function parsePeopleSetting(setting: string): Person[] {
  const entries = setting
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.map((entry) => {
    const [name = "", ...rest] = entry.split("=");
    const address = cleanTextAddress(rest.join("="));
    if (!name.trim() || !address) {
      throw new Error(
        `HOME_AI_TEXT_PEOPLE should look like "Jim=207-555-0123, Dani=207-555-0124". Check the entry that starts with "${name.trim().slice(0, 12)}".`,
      );
    }
    return { name: name.trim(), address, username: null };
  });
}

/**
 * A mistake in the setting leaves those people out instead of stopping home-ai.
 */
function readPeopleSetting(setting: string): Person[] {
  try {
    return parsePeopleSetting(setting);
  } catch (error) {
    console.error(`[jobs] ${(error as Error).message} Nobody in it gets texts until that's fixed.`);
    return [];
  }
}

function capitalize(username: string): string {
  return username.charAt(0).toUpperCase() + username.slice(1);
}

export function findPerson(people: Person[], name: string): Person | undefined {
  return people.find((person) => isSameName(person.name, name));
}
