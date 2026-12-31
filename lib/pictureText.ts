/** Text that was read in a picture. No server code, so the browser can import it. */

type Share = [x: number, y: number];

/** A row or a column of text. Places are shares of the picture's width and height. */
export type PictureRow = {
  text: string;
  /** Rows with the same number belong together, such as those of one speech bubble. */
  block: number;
  /** Where it starts, and from there to its end and across it. It can be slanted. */
  from: Share; along: Share; across: Share;
  /** How far along it each character's part ends, from 0 to 1, for each UTF-16 unit of the text. The parts leave no gaps. */
  ends: number[];
  /** Whether it is a column, read from its top. */
  upright?: true;
};
