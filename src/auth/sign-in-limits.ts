import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";

const WINDOW_SECONDS = 15 * 60;

/**
 * How many wrong passwords are allowed in 15 minutes. The first limit is the one people run into. The other two are
 * for someone who tries many accounts, or has many addresses. They're a lot higher, so a stranger can't easily lock
 * somebody out, and one person's mistakes don't lock out everyone behind the same address.
 */
const TRIES_PER_PERSON_AND_ADDRESS = 5;
const TRIES_PER_ADDRESS = 30;
const TRIES_PER_PERSON = 100;

/**
 * Counts wrong passwords, so nobody can keep guessing. The counts are kept in memory for 15 minutes.
 */
export class SignInLimits {
  #limits = [
    { limiter: makeLimiter(TRIES_PER_PERSON_AND_ADDRESS), getKey: (...parts: string[]) => JSON.stringify(parts) },
    { limiter: makeLimiter(TRIES_PER_ADDRESS), getKey: (address: string) => address },
    { limiter: makeLimiter(TRIES_PER_PERSON), getKey: (_address: string, username: string) => username },
  ];

  /**
   * Counts a try as wrong until we know better, so sending many guesses at once doesn't get around the limits.
   *
   * @returns how many seconds to wait, or null if they may try now
   */
  async countTry(address: string, username: string): Promise<number | null> {
    for (const { limiter, getKey } of this.#limits) {
      try {
        await limiter.consume(getKey(address, username));
      } catch (refusal) {
        if (!(refusal instanceof RateLimiterRes)) throw refusal;
        return Math.ceil(refusal.msBeforeNext / 1000);
      }
    }
    return null;
  }

  /**
   * Takes back the try that turned out to be right, and forgets this person's earlier mistakes on this address.
   */
  async forgetTry(address: string, username: string): Promise<void> {
    const [personal, ...shared] = this.#limits;
    await personal!.limiter.delete(personal!.getKey(address, username));
    await Promise.all(shared.map(({ limiter, getKey }) => limiter.reward(getKey(address, username))));
  }
}

function makeLimiter(points: number): RateLimiterMemory {
  return new RateLimiterMemory({ points, duration: WINDOW_SECONDS });
}
