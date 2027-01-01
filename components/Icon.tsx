/** Line icons on a 24 grid, drawn in the color of the text beside them, like the tab bar's. */
export const ICON = {
  play: "M8 5.5v13l10.5-6.5z",
  /** Leaves Zuke. Goes after the words, where people look for it. */
  away: "M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10",
  edit: "M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17zM14.5 7.5l2 2",
  trash: "M4.5 7h15M10 7V4.5h4V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5",
  check: "M5 12.5l4.5 4.5L19 7.5",
  cross: "M7 7l10 10M17 7L7 17",
  /** Turns back on itself, for doing something again. */
  again: "M4 12a8 8 0 1 0 2.4-5.7M4 3.5V9h5.5",
  /** The other way around: gets the newest of something. */
  reload: "M20 12a8 8 0 1 1-2.4-5.7M20 3v5h-5",
  /** Takes the last step back. */
  undo: "M8.5 4.5L4 9l4.5 4.5M4 9h10a5.5 5.5 0 0 1 0 11h-4",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20",
  filter: "M4 6h16M7 12h10M10 18h4",
  back: "M15 5l-7 7 7 7",
  /** Out through a door. */
  signOut: "M9 20H5.5A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4H9M15 8l4 4-4 4M19 12H9",
  /** In through the same door. */
  signIn: "M15 4h3.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H15M9 8l4 4-4 4M13 12H4",
  forward: "M9 5l7 7-7 7",
  /** To the video before and after this one. The bar tells them from the arrow that leaves the page. */
  previous: "M18.5 5.5v13L9 12zM5 5.5v13",
  next: "M5.5 5.5v13L15 12zM19 5.5v13",
  /** Opens what is under it. */
  more: "M6 9l6 6 6-6",
  /** Picks one of several, where a single chevron would say that something opens underneath. */
  pick: "M8 9.5l4-4 4 4M8 14.5l4 4 4-4",
  up: "M12 19.5v-15M5.5 11L12 4.5l6.5 6.5",
  down: "M12 4.5v15M5.5 13l6.5 6.5 6.5-6.5",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  /** A clipboard, and an arrow for going right on with what is on it. */
  paste: "M8.5 5H6.5A1.5 1.5 0 0 0 5 6.5v12.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V6.5A1.5 1.5 0 0 0 17.5 5h-2M8.5 3.5h7v3.5h-7zM8.7 13.7h6.6M12.6 11l2.7 2.7-2.7 2.7",
  share: "M12 15V3.5M7.5 8L12 3.5 16.5 8M5 12v8h14v-8",
  /** Brings something in: an arrow down into a tray, the reverse of share. */
  import: "M12 4v10.5M7.5 10L12 14.5 16.5 10M5 14.5V20h14v-5.5",
  /** A plug, for the apps Zuke connects to. */
  plug: "M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21",
  /** Saves a file, the arrow coming down onto the ground. */
  download: "M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14",
  timer: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 2.5M9.5 2.5h5",
  pause: "M9 5.5v13M15 5.5v13",
  /** A loudspeaker, for audio on a card. Crossed out while it goes without. */
  sound: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9.2a4 4 0 0 1 0 5.6M18.3 6.5a8 8 0 0 1 0 11",
  soundOff: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5",
  /** For playing a sentence here, where a loudspeaker says whether a card has it. */
  headphones: "M4.5 17v-4a7.5 7.5 0 0 1 15 0v4M4.5 14H8v6H6a1.5 1.5 0 0 1-1.5-1.5zM19.5 14H16v6h2a1.5 1.5 0 0 0 1.5-1.5z",
  /** Lyrics, and a song without a cover. */
  song: "M9 17.5V6l10-2v11.5M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z",
  plus: "M12 5v14M5 12h14",
  graph: "M5 20v-7M12 20V5M19 20v-10",
  table: "M4 6h16M4 12h16M4 18h16M10 6v12",
  minus: "M5 12h14",
  /** A row that can be pulled to another place. */
  grip: "M5 9h14M5 15h14",
  /** The same screen with lines of text as the player's subtitles button, so the two read as related. */
  subtitles: "M6 5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM7 12h3M13 12h4M7 15.5h6M15.5 15.5H17",
  /** A frame around a letter, for reading the text in a picture. */
  readPicture: "M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5M8.5 8.7h7M12 8.7v7",
  /** Hills and the sun in a frame. */
  picture: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM4.5 17l4.7-5.5 4 4.5 2.3-2.2 4 3.7M15.3 8.8h.01",
  /** A marker over a line, for whether a saved word is highlighted. Struck through while it is not. */
  marker: "M9 11l7.5-7.5a1.8 1.8 0 0 1 2.5 0l1.5 1.5a1.8 1.8 0 0 1 0 2.5L13 15M9 11l4 4M9 11l-1.5 3.5 2 2L13 15M4 21h16",
  markerOff: "M9 11l7.5-7.5a1.8 1.8 0 0 1 2.5 0l1.5 1.5a1.8 1.8 0 0 1 0 2.5L13 15M9 11l4 4M9 11l-1.5 3.5 2 2L13 15M4 21h16M3 4l17 14",
  /** Keeps a word. Filled in once it is kept. */
  save: "M7 4h10a1 1 0 0 1 1 1v15l-6-4.4L6 20V5a1 1 0 0 1 1-1z",
  /** A card with lines of writing, for saved words. */
  deck: "M4.5 9.5h15v10h-15zM6.5 6.5h11M8.5 3.5h7",
  /** A dumbbell, for studying beyond what is due. */
  practice: "M4.9 11.4L12.6 19.1M11.4 4.9L19.1 12.6M3.7 15.9L8.1 20.3M15.9 3.7L20.3 8.1M8.7 15.3L15.3 8.7",
  /** For the bottom bar: a tab with its name under it, a round one between others, a sparkle, a drop of color, and a bar that goes down. */
  named: "M12 4.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM6.5 19h11",
  rounded: "M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM2.5 12h.01M21.5 12h.01",
  sparkle: "M12 3.5l2.1 6.4 6.4 2.1-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1z",
  color: "M12 3.5s6 6.3 6 10.6a6 6 0 0 1-12 0c0-4.3 6-10.6 6-10.6z",
  /** For a card that rests until somebody wakes it. */
  rest: "M19.5 14.4A8 8 0 0 1 9.6 4.5a8 8 0 1 0 9.9 9.9z",
  sink: "M12 3.5v9.5M7.8 9l4.2 4.2L16.2 9M4 19h16",
  /** Something that is part full, a number on a card, and what comes up from a tab that is held. */
  level: "M5.5 4.5h13l-1.6 14a1.5 1.5 0 0 1-1.5 1.3H8.6a1.5 1.5 0 0 1-1.5-1.3zM6.5 12.5h11",
  tally: "M4 9.5h12v10.5H4zM19 8.3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  hold: "M5.5 3.5h13A1.5 1.5 0 0 1 20 5v8a1.5 1.5 0 0 1-1.5 1.5h-4L12 17l-2.5-2.5h-4A1.5 1.5 0 0 1 4 13V5a1.5 1.5 0 0 1 1.5-1.5zM8 7.5h8M8 10.7h8M12 20.7h.01",
  /** The screen of a phone, with its bar. */
  bar: "M7.5 3h9A1.5 1.5 0 0 1 18 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5v-15A1.5 1.5 0 0 1 7.5 3zM6 16h12",
  /** Where somebody is, where something goes, and what lets light through. */
  here: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z",
  sideways: "M4 12h16M7.5 8.5L4 12l3.5 3.5M16.5 8.5L20 12l-3.5 3.5",
  clear: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4v16M12 8h6.5M12 12h8M12 16h6.5",
  /** Several videos one after another: lines, and something to play. */
  playlist: "M4 6.5h16M4 12h8M4 17.5h8M15.5 11.5v8l5.5-4z",
  /** One more on that list. */
  addToList: "M4 6.5h16M4 12h9M4 17.5h6M17 13v8M13 17h8",
  /** Seen to the end, and the same for all of a list up to here. */
  watched: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM8.3 12.2l2.6 2.6 4.8-5.2",
  upTo: "M4 6h12M4 12h7M4 18h7M14 15.5l2.5 2.5 4.5-5",
  /** Off a list, where it is not gone. */
  takeOff: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM8 12h8",
  /** Leaves it to chance. */
  dice: "M6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4zM8.7 8.7h.01M15.3 8.7h.01M12 12h.01M8.7 15.3h.01M15.3 15.3h.01",
  words: "M5 4.5h14v15H5zM8.5 9h7M8.5 12.5h7M8.5 16h4",
  /** The chapters of a book, one under another. */
  contents: "M4.5 6.5h.01M9 6.5h11M4.5 12h.01M9 12h11M4.5 17.5h.01M9 17.5h11",
  /** An open book. */
  book: "M12 6.5C10 5 7 4.5 3.5 4.5v13.5c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2V4.5C17 4.5 14 5 12 6.5zM12 6.5V20",
} as const;

export function Icon({ d, size = 18, weight = 2.2 }: { d: string; size?: number; weight?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flex: "none" }}>
      <path d={d} />
    </svg>
  );
}
