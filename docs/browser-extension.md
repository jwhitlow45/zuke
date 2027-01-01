# Browser extension

The extension logs what you watch in a desktop browser, looks up words on any page, and saves them as flashcards.

## Install

- **Firefox** (140 or newer): install [Zuke from Mozilla](https://addons.mozilla.org/firefox/addon/zuke/). Then click its icon while Zuke is open, and click Connect.
- **Chrome, Edge, Brave**: in Zuke on your computer, open Settings, Sources, Browser extension. The download already holds your address and a key, so there is nothing to set up. Unzip it, open `chrome://extensions`, turn on Developer mode, click Load unpacked, and choose the folder.

What the extension sends is in [PRIVACY.md](../PRIVACY.md).

### Signing it for Firefox yourself

Zuke also has a download for Firefox, with an ID of your own. Firefox keeps only add-ons that Mozilla has signed, which is free and needs a Mozilla account. Upload the download at [addons.mozilla.org](https://addons.mozilla.org/developers/addon/submit/distribution), choose "On your own", and open the signed file in Firefox. It holds no address and no key, so Mozilla never sees either, and one signed file works for everybody in the house.

To try it without signing, open `about:debugging`, This Firefox, Load Temporary Add-on. That lasts until Firefox closes.

## What it counts

It counts only while something with sound plays, and never counts previews or skipped parts. On YouTube and Netflix it knows which audio track is on. Other sites do not say, so Zuke asks once in History and remembers the answer. The stats add up each site under one name and show how much came from the TV, a browser, or a file. Under Settings, What counts, any of them can be left out of your time, such as music. With "Show uncounted time on Today" turned on there, the graph shows that time too, in the muted color of its kind and with the icon crossed out. It adds to no total.

## Looking up words

Hold Shift and point at a word in captions, in YouTube's transcript, or in the text of a page, and it opens what Zuke knows about it: reading, how it is conjugated, and meanings. The video waits meanwhile. A saved word goes to your flashcards like one saved in Zuke, with its sentence and the audio of the line where that is possible:

- On YouTube, Zuke gets the audio itself if `EXPERIMENTAL_YOUTUBE_AUDIO` is on.
- On other sites, the extension plays the line once more and records it.
- Protected video, such as on Netflix, cannot be recorded. There, and for the text of a page, Anki reads the sentence aloud.

This works on the built-in video sites at once. The switch behind the Zuke icon allows it on every site. Without that, select a word, right click it, and choose Look up in Zuke.
