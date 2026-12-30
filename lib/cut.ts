/**
 * Everything from each opening mark up to the next closing one, as `change` puts it, or taken out.
 *
 * Cards, pages, and captions are written by anybody. An expression such as
 * /<[^>]*>/g follows every opening mark to the end of the text when nothing
 * closes it, so a few hundred thousand of them would keep Zuke from answering
 * anybody for minutes. Here the search is over once a closing mark is missing.
 */
export function cut(text: string, open: RegExp, close: RegExp, change: (inside: string) => string = () => ""): string {
  const opens = new RegExp(open, "gi"), closes = new RegExp(close, "gi");
  let left = "", from = 0;
  for (;;) {
    opens.lastIndex = from;
    const start = opens.exec(text);
    closes.lastIndex = opens.lastIndex;
    const end = start && closes.exec(text);
    if (!end) return left + text.slice(from);
    left += text.slice(from, start.index) + change(text.slice(opens.lastIndex, end.index));
    from = closes.lastIndex;
  }
}

export const withoutTags = (html: string, instead = "") => cut(html, /</, />/, () => instead);

const UNREAD = [[/<!--/, /-->/], [/<rt\b[^<>]*>/, /<\/rt>/], [/<rp\b[^<>]*>/, /<\/rp>/], [/<style\b[^<>]*>/, /<\/style>/], [/<script\b[^<>]*>/, /<\/script>/]] as const;
/** Takes out what stands in the markup of a card and is no part of its text, and the kana above its kanji. */
export const withoutUnread = (html: string) => UNREAD.reduce((left, [open, close]) => cut(left, open, close), html);
