const FORGET_MS = 3_600_000;
const MAX_WAIT_SECONDS = 60;

/**
 * Slows repeated failed sign-ins and tries at one-time links. It counts per address, so a stranger
 * elsewhere can't slow a member down, and it never waits more than a minute.
 *
 * ponytail: kept in memory, so a restart forgets it, and an attacker with many
 * addresses gets a count for each. Move it to Postgres if there is ever more
 * than one server process. Group IPv6 addresses by /64 if the site gets one.
 */
export class Throttle {
  readonly #failures = new Map<string, { count: number; last: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The seconds to wait. 0 means go ahead, and counts as a failure until `succeeded`. */
  take(address: string, username: string): number {
    const now = this.#now();
    for (const [key, { last }] of this.#failures) {
      if (now - last > FORGET_MS) this.#failures.delete(key);
    }
    const limits = [
      { key: this.#pair(address, username), free: 5 },
      { key: address, free: 30 },
    ];
    const wait = Math.max(...limits.map(({ key, free }) => this.#wait(key, free, now)));
    if (wait > 0) return wait;
    for (const { key } of limits) {
      this.#failures.set(key, { count: (this.#failures.get(key)?.count ?? 0) + 1, last: now });
    }
    return 0;
  }

  succeeded(address: string, username: string): void {
    this.#failures.delete(this.#pair(address, username));
    const all = this.#failures.get(address);
    if (all) all.count -= 1;
  }

  #pair(address: string, username: string) {
    return `${address} ${username}`;
  }

  #wait(key: string, free: number, now: number): number {
    const failure = this.#failures.get(key);
    if (!failure || failure.count < free) return 0;
    const pause = Math.min(MAX_WAIT_SECONDS, 2 ** (failure.count - free));
    return Math.max(0, Math.ceil(pause - (now - failure.last) / 1000));
  }
}
