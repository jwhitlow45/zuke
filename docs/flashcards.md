# Flashcards

Zuke sends the words you save to Anki, jpdb, or Mochi, and shows the cards of Anki, jpdb, and WaniKani to study. It is not made or endorsed by any of them.

- [Studying inside Zuke](#studying-inside-zuke)
- [Anki without a computer](#anki-without-a-computer)
- [Audio on cards](#audio-on-cards)
- [Pitch accent, stress, and tones](#pitch-accent-stress-and-tones)
- [Card options](#card-options)

## Studying inside Zuke

Once Anki, jpdb, WaniKani, or Mochi is connected, the Library page has a link to Flashcards, which lists every deck and what is due in it. The app a card is from decides which one comes next and when it returns. Zuke shows the card as its deck designed it, passes the answer on, and stores neither.

- **Anki** needs the add-on that comes with Zuke, so this works with [Anki on a server](#anki-without-a-computer). Undo, or a swipe to the right on a card, goes back to the last sync. Parts of a card that fold up, such as `<details>` and hint fields, open with a tap. Scripts in card templates do not run, answers are not typed in, and nothing loads from other websites.
- **WaniKani** has its reviews and lessons here, and its Extra Study: recent lessons, recent mistakes, and burned items. That needs an API token that may create reviews and start assignments. An answer cannot be taken back.
- **jpdb** has its reviews here, for words, and new words in the order of their deck. Its kanji cards stay on jpdb, because its API leaves them out. An answer cannot be taken back.
- **Mochi** offers no way for another app to answer a card. Zuke shows what is due and links to Mochi.

A swipe to the left on a deck, there or in the Library, shows more to open: custom study, the deck's settings, and for Anki [all of its cards](#the-cards-of-a-deck).

### Groups of decks

Flashcards starts with one group for each app. The pencil at its top changes that:

- **Groups of your own** hold decks of any app, so a WaniKani deck can stand next to one from Anki. Groups and decks are put in order by pulling them at their handles, and the names of groups can be changed. Deleting a group sends its decks back to those of their apps.
- **Decks taken off** with the minus are gone from Flashcards, Today, and the Library, and their cards are not counted there. They wait under More decks. A deck brings the decks inside it along. Nothing changes in the app itself.
- **New decks** go to the group of their app, to another group, or stay off the page. That is chosen for each app.

The Flashcards section of Today and of the Library follows the same order.

### The cards of a deck

For Anki, Zuke lists every card of a deck: under Cards, after a swipe to the left on the deck, and in the deck's settings. This needs only AnkiConnect, and no add-on.

The list can be searched, narrowed to new, due, or suspended cards, and turned around to start with the oldest. A tap opens a card and shows its answer as the deck designed it, with what can be done with it:

- **Listen** plays the sounds of the answer one after another.
- **Suspend** keeps the card in its deck, but it no longer comes up until it is unsuspended.
- **Remove** takes the card out of Anki for good, along with its reviews. Cards that Anki makes from the same note, such as one for each direction, go with it. So does the saved word, if Zuke made the card for one.

### Custom study

A deck can be studied beyond what is due:

| | Anki | jpdb |
| --- | --- | --- |
| More new cards today | Yes | Yes |
| More reviews today | Yes | |
| Forgotten cards | Yes | Yes |
| Review ahead | Yes | Yes |
| Preview new cards | Yes | |
| By state | Yes | Yes |
| By tag | Yes | |

Anki collects the cards in a deck named Custom Study Session, the same one its own custom study uses.

### Study time

The clock of a card runs from the answer before it to its own, as in Anki. It stops while Zuke is out of sight, and goes on when the card is back, also after Undo or another page. One answer counts for 60 seconds at most.

- **Anki** gets the time with each answer, so its statistics and the log in Zuke show the same. A deck with another "Maximum answer seconds" in Anki follows that.
- **WaniKani and jpdb** have no place for it. Zuke logs the time it measured. Only answers given on their own sites are estimated.

### When it syncs

Zuke asks each service as rarely as it can:

- Anki asks AnkiWeb every 10 minutes while something changes, and every 30 minutes while nothing does. All answers of a sitting go in one sync, two minutes after the last. Opening Flashcards syncs first, at most once a minute.
- What is due in WaniKani and jpdb is asked for once per sitting, and what is on their cards is asked for once. After that, each answer is one request.
- Mochi is asked every 15 minutes what is due. All its cards are read only after reviews, or twice a day. The words of jpdb are read once an hour.

## Anki without a computer

Anki can run beside Zuke, in a container that is off by default. Reviews from a phone and saved words then sync by themselves, with no computer on, and the cards can be studied inside Zuke.

```sh
echo "COMPOSE_PROFILES=anki" >> .env
docker compose up -d
```

Then an admin opens Settings, Sources, Anki, and signs in with an AnkiWeb account. The cards download by themselves. If both sides have cards that cannot be merged, Zuke asks which to keep.

- It holds one person's cards, downloads 360 MB once, and needs about 250 MB of memory. Set `TZ` in `.env` to your time zone.
- The password goes to Anki once and is stored nowhere. Anki keeps a key for your account, as it does on a computer. [AnkiWeb's terms](https://ankiweb.net/account/terms) allow syncing through Anki itself, which is what this does.
- No port is published. Anyone who can reach this container can read and delete the cards, so keep it that way.
- For a sync server of your own, set `ANKI_SYNC_URL` to its address.
- Backups made by Zuke do not hold these cards. AnkiWeb has them.

If you already run Anki on a server, copy [`anki/addon`](../anki/addon) into its `addons21/zuke` folder and restart it. The same sign-in then works for that connection, and its cards can be studied in Zuke. The add-on listens on the port after AnkiConnect's, usually 8766, with the same address and key.

## Audio on cards

A word saved from your own Plex, Jellyfin, or Emby puts the audio of its sentence on the card in Anki or Mochi. In Anki, a card without audio has the sentence read aloud by the voice of the device.

The decks Zuke makes for saved words have this on, and all others have it off. The switch "Audio from videos" on each deck in Settings, Words and decks changes that, and each saved word has a button of its own. Adding a deck to Anki fetches no audio.

Experimental: `EXPERIMENTAL_YOUTUBE_AUDIO=true` in `.env` does the same for words saved from YouTube. Zuke then downloads those few seconds with yt-dlp, without an account. YouTube's terms do not allow downloading, and it can start to refuse at any time.

For each Anki deck studied in Zuke, you choose when its cards play. The speaker at the top of a card sets it for the deck being studied and all decks inside it. Settings, Words and decks sets it for one deck:

- **As in Anki** plays each sound with the side it is on, and follows the options of the deck in Anki. The sound of a question goes on to its end when the answer has none of its own.
- **Before the answer** plays all audio of the card with the question, including what is only on the answer.
- **After the answer** keeps the question quiet, and plays all audio once the answer shows.

A deck inside another follows it until you change it. Anki itself keeps playing cards its own way.

The last line of a card has a speaker for each of its sounds, wherever the deck put them: those of the question first, then those only on the answer. The one that is playing lights up. The line stays in view while a word is looked up.

On an iPhone or iPad, card audio plays in silent mode too and pauses music from other apps. With "Audio in silent mode" turned off, behind the same speaker at the top, it plays along with that music, and silent mode silences it.

Cards that are in a deck already can get a recording of a person saying their word, in Anki and Mochi. Open a deck in Settings, Words and decks, and turn on "Voice recordings". Zuke adds them to the cards in that deck and in the decks inside it, and to new cards as they come. jpdb takes no audio from other apps.

- **Verbs and adjectives in Japanese** come from [OJAD](https://www.gavo.t.u-tokyo.ac.jp/ojad/), the accent dictionary of the University of Tokyo: a man for the dictionary form, and a woman for the ます form. A card that shows both forms gets both. OJAD is for education and research. Do not use its recordings commercially, and do not publish a deck that has them.
- **Everything else** comes from [Wikimedia Commons](https://commons.wikimedia.org), for every language with a dictionary. Most of it is from [Lingua Libre](https://lingualibre.org) and Wiktionary.

No recording is better than a wrong one. A card whose word can be read in more than one way, such as 辛い or 開く, gets one only when its kana, furigana, or meaning say which, and a file only counts when it says the same. Of 198 common words in Japanese, 171 got a recording.

In Anki, only the text of one field changes: an empty field for the audio of the word, or the end of a field that is shown with the answer and never with the question. Fields, note types, and cards that have a recording already stay as they are. Anki has to be open. Turned off, a deck keeps its recordings, and the trash can beside their number takes exactly those off again.

The recordings are cut to the word and made equally loud. Those from Commons are free to share, most of them under a license that asks for credit. So each file names whoever made it, the license, its page on Commons, and that it was changed, in the tags of the MP3. That goes along when you share a deck. Keep it there.

## Pitch accent, stress, and tones

The answer of a card in Anki can show what the spelling of its word leaves out, in the languages where that is the case:

| | Languages | Shown as |
| --- | --- | --- |
| Pitch accent | Japanese | A line over the kana that are high, with a hook where the pitch falls. This is the accent of Tokyo. |
| | Croatian and Serbian | The four accent marks |
| Stress | Russian, Ukrainian, Bulgarian, Lithuanian | The mark that dictionaries print |
| | Italian, German, Dutch, Romanian, Tagalog | A line under the stressed vowel |
| Tones | Chinese, Thai, Vietnamese | The way each syllable moves, drawn over it. Vietnamese has the tones of Hanoi. |

It goes on the word itself, or on its reading when the card has one. A card with no such place gets a line under the word.

Cards made by Zuke show it from the start. For all other cards it is off until you turn it on, deck by deck, in Settings, Words and decks. A deck that holds both kinds has a third choice, only Zuke's cards. Decks inside follow the deck around them until you change them. A deck in any other language does not have the setting. Spanish spells its stress, for example, and Finnish always stresses the first syllable.

Zuke draws it while you study here and writes nothing to Anki. The dictionary shows the same. A card has none when its deck shows it already, and when it is not certain which word or which accent is right. Of the 1,501 words in Kaishi 1.5k, 1,237 have a pitch accent, and 1,224 of those are the same as in the deck itself.

## Card options

The letters at the top of a card open its settings.

**Card size** makes everything on the cards of a deck, and of the decks inside it, larger or smaller. Each device keeps its own size.

**Answer buttons** leaves out the answers you do not use, in an app with more than two: Hard and Easy in Anki, for example. One for a card you did not know and one for a card you knew always stay. The choice is for all decks of that app on this device. The number keys stay the same. When the usual answer has no button, the space bar, or a tap that gives it, gives the nearest one left for a card you knew.

**Suspend card**, for Anki, asks for a second tap. The card stays in its deck, but it no longer comes up. Undo brings it back, and later it can be unsuspended among [the cards of its deck](#the-cards-of-a-deck).

**Kana** is there for Anki decks in Japanese, and also in Settings, Words and decks. It works with furigana, with kana in parentheses, and with a line of kana beside the kanji, so the deck stays as it is:

- **As in Anki** shows what the deck shows.
- **Always** also adds kana where the deck has none.
- **On the answer** covers kana on the question.
- **When tapped** covers them on both sides. A tap on one, or the K key, uncovers all kana of that card.

A word with no kanji is never covered.

**Tap on question** shows the answer, or plays the audio of the question. A question without audio shows the answer either way.

**Tap on answer** plays the audio of the card, gives the usual answer, such as Good, or does nothing. It is about a tap beside the words, since a tap on a word looks it up. Each device keeps its own choice for both.
