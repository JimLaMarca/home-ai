import type { Person } from "../../jobs/people.ts";

export const samplePeople: Person[] = [
  { name: "Jim", address: "+12075550123", username: "jim" },
  { name: "Dani", address: "+12075550124", username: "dani" },
];

export const listSamplePeople = async (): Promise<Person[]> => samplePeople;
