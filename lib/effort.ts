import { InvalidInput } from "./entries";

export const TOO_LARGE = "That book is too large.";

/** Far more than any real book has. The longest novels come to some hundred thousand of each, and 5 million letters. */
const MOST_STEPS = 3_000_000, MOST_KEPT = 1_000_000, MOST_TEXT = 16_000_000;
/** What anybody else waits for at most while a book is read. */
const TURN_MS = 20;

/**
 * What reading one book may take. A small file can unpack to millions of tags
 * or lines. Each takes time and memory, and all of Zuke runs in the process
 * that reads them.
 */
export class Effort {
  #steps = 0;
  #kept = 0;
  #text = 0;
  #since = performance.now();

  /** For each piece looked at. */
  step(by = 1) { if ((this.#steps += by) > MOST_STEPS) throw new InvalidInput(TOO_LARGE); }
  /** For each piece that stays in memory. */
  keep(by = 1) { if ((this.#kept += by) > MOST_KEPT) throw new InvalidInput(TOO_LARGE); }
  /** For letters, however few pieces they come in. */
  text(length: number) { if ((this.#text += length) > MOST_TEXT) throw new InvalidInput(TOO_LARGE); }

  get isDue() { return performance.now() - this.#since > TURN_MS; }
  /** Lets others go first. */
  async rest() {
    await new Promise((resolve) => setImmediate(resolve));
    this.#since = performance.now();
  }
}
