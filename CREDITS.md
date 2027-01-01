# Credits

Zuke's own code is under the [GNU Affero General Public License v3.0](LICENSE) only. Everything listed here keeps its own license.

## Dictionaries

Zuke downloads these into its own database, for each language somebody is learning.

| What | Used for | License |
| --- | --- | --- |
| [JMdict](https://www.edrdg.org/wiki/JMdict-EDICT_Dictionary_Project.html) and [JMnedict](https://www.edrdg.org/enamdict/enamdict_doc.html), in the [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) format | Japanese words, and how names are read | [EDRDG license](https://www.edrdg.org/edrdg/licence.html), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [Wiktionary](https://en.wiktionary.org), by way of [wty](https://github.com/yomidevs/wiktionary-to-yomitan) | Words in every other language, and their stress and tones. For Italian, German, and Dutch, part of the stress comes from the Wiktionary in that language. | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

JMdict and JMnedict are the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/).

## Japanese data

| What | Used for | License |
| --- | --- | --- |
| [UniDic](https://clrd.ninjal.ac.jp/unidic/) of the National Institute for Japanese Language and Linguistics | Pitch accents, shown only where Wiktionary says the same. `scripts/pitch.mts` puts them together. | [BSD](db/pitch-license.txt) |
| [Wikidata](https://www.wikidata.org) | How common each reading of a name is, counted among 214,000 people by `scripts/names.mts` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [Tanaka Corpus](https://www.edrdg.org/wiki/Tanaka_Corpus.html) of [Tatoeba](https://tatoeba.org) | Which word a sentence means | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |

## Text in videos and manga

These are part of the Docker image and of the desktop app, with their licenses in `dist/ocr`.

| What | Used for | License |
| --- | --- | --- |
| [PP-OCRv6_manga](https://huggingface.co/Kellenok/PP-OCRv6_manga) by Kellenok, trained further from PP-OCRv6 of [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | Finding and reading the text | [Apache 2.0](https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE) |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | Running that model | [MIT](https://github.com/microsoft/onnxruntime/blob/main/LICENSE), and [others for its parts](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) |

## Programs in the desktop app

The app comes with these, and their licenses are in its folder `licenses`. Versions are in `desktop/programs.json`.

| What | Used for | License |
| --- | --- | --- |
| [Electron](https://www.electronjs.org) and [Chromium](https://www.chromium.org) | The window | [MIT](https://github.com/electron/electron/blob/main/LICENSE), and others for the parts of Chromium |
| [PostgreSQL](https://www.postgresql.org), built by [theseus-rs](https://github.com/theseus-rs/postgresql-binaries) | The database | [PostgreSQL License](https://www.postgresql.org/about/licence/) |
| [ffmpeg](https://ffmpeg.org), built by [Jellyfin](https://github.com/jellyfin/jellyfin-ffmpeg) | Audio on cards | [GPL-3.0](https://github.com/jellyfin/jellyfin-ffmpeg/blob/jellyfin/COPYING.GPLv3) |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Links and transcripts from video sites | [Unlicense](https://github.com/yt-dlp/yt-dlp/blob/master/LICENSE), and [others for its parts](https://github.com/yt-dlp/yt-dlp/blob/master/THIRD_PARTY_LICENSES.txt) |

## Voice recordings

Recordings on cards are from [OJAD](https://www.gavo.t.u-tokyo.ac.jp/ojad/), and from the volunteers of [Lingua Libre](https://lingualibre.org) and [Wikimedia Commons](https://commons.wikimedia.org). [Audio on cards](docs/flashcards.md#audio-on-cards) says what may be done with them.

## Lyrics

Lyrics are from [LRCLIB](https://lrclib.net), where people share them.

## Pictures

The whale on the Docker Hub button is from [Simple Icons](https://simpleicons.org), under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

The pictures for the Firefox store, in `docs/firefox-store`, show these:

| What | By | License |
| --- | --- | --- |
| [「パリパリ」簡単！羽付き焼きそばの作り方](https://www.youtube.com/watch?v=Bua-EMoHaNQ) | ちゅうかなべ Chūkanabe | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| [Sintel](https://durian.blender.org) | Blender Foundation | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| [漬物](https://ja.wikipedia.org/wiki/漬物) on Wikipedia | Its authors | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [Nukazuke](https://commons.wikimedia.org/wiki/File:Nukazuke.jpg) | DoWhile | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| [Eggplant tsukemono](https://commons.wikimedia.org/wiki/File:Eggplant_tsukemono_by_irrational_cat.jpg) | irrational_cat | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) |
| [What is Creative Commons?](https://commons.wikimedia.org/wiki/File:What_is_Creative_Commons%3F_%E4%BB%80%E9%BA%BC%E6%98%AF%E5%89%B5%E7%94%A8CC%EF%BC%9F%EF%BC%88%E6%97%A5%E6%9C%AC%E8%AA%9E%EF%BC%89.webm) | Shangkuanlc | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
