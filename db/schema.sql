-- Single source of truth for the schema.
--
-- lib/db.ts executes this file on first connection, in the web server and in
-- the worker, so it must stay idempotent.

CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username        TEXT        NOT NULL,
  password_hash   TEXT        NOT NULL,
  is_admin        BOOLEAN     NOT NULL DEFAULT false,
  -- Encrypted with APP_SECRET. Present but not yet confirmed while
  -- totp_enabled_at is null, so an abandoned setup never locks anyone out.
  totp_secret     TEXT,
  totp_enabled_at TIMESTAMPTZ,
  -- The last accepted time step. A code is refused at or before this step, so
  -- one that was shoulder surfed cannot be used a second time.
  totp_last_step  BIGINT      NOT NULL DEFAULT 0,
  timezone        TEXT        NOT NULL DEFAULT 'UTC',
  -- The hour a new day starts, so a 1 am episode can count for the night before.
  day_start_hour  SMALLINT    NOT NULL DEFAULT 0 CHECK (day_start_hour BETWEEN 0 AND 12),
  -- What the dashboard fills up toward the daily goal. Names are in lib/vessels.ts.
  vessel          TEXT        NOT NULL DEFAULT 'jar',
  -- Null until the setup questions after sign up are answered.
  onboarded_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Draw what is left out of the time in the graphs anyway, in muted colors.
ALTER TABLE users ADD COLUMN IF NOT EXISTS show_uncounted BOOLEAN NOT NULL DEFAULT false;
-- Videos in another language with English subtitles stay in the log, but only count if this is on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS count_english_subtitles BOOLEAN NOT NULL DEFAULT true;
-- Whether Review asks about videos with unknown subtitles.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ask_subtitles BOOLEAN NOT NULL DEFAULT true;
-- How many days Today shows when its address names none.
ALTER TABLE users ADD COLUMN IF NOT EXISTS today_range INT NOT NULL DEFAULT 7 CHECK (today_range IN (7, 30, 90, 365));
-- Whether a month that is over can be watched as a recap.
ALTER TABLE users ADD COLUMN IF NOT EXISTS recaps BOOLEAN NOT NULL DEFAULT true;
-- What Zuke opens with and the bar at the bottom of a phone, as lib/bar.ts reads it. Only what they chose is in it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS bar JSONB;
-- What is on their Library page, in order, as lib/sections.ts names it. Null for what the page starts with.
ALTER TABLE users ADD COLUMN IF NOT EXISTS library_sections JSONB;
-- The same for Today.
ALTER TABLE users ADD COLUMN IF NOT EXISTS today_sections JSONB;
-- How the decks on Flashcards are grouped, as lib/deckGroups.ts reads it. Null for a group for each app.
ALTER TABLE users ADD COLUMN IF NOT EXISTS deck_groups JSONB;
-- Colors of the app. Theme names are in lib/themes.ts, and appearance is light, dark, or as the device is set.
ALTER TABLE users ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'eggplant';
-- Colors of the graphs, also from lib/themes.ts.
ALTER TABLE users ADD COLUMN IF NOT EXISTS graph_colors TEXT NOT NULL DEFAULT 'pickles';
ALTER TABLE users ADD COLUMN IF NOT EXISTS appearance TEXT NOT NULL DEFAULT 'auto' CHECK (appearance IN ('auto', 'light', 'dark'));
-- Whether a theme chosen on one device is for all of them. Without it, those here are what a new device starts with.
ALTER TABLE users ADD COLUMN IF NOT EXISTS same_theme BOOLEAN NOT NULL DEFAULT true;
-- Highlight a saved word everywhere, or only in the videos and books it was saved from.
ALTER TABLE users ADD COLUMN IF NOT EXISTS highlight_everywhere BOOLEAN NOT NULL DEFAULT true;
-- The newest version of Zuke an admin has put the notice about away for.
ALTER TABLE users ADD COLUMN IF NOT EXISTS release_dismissed TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users (lower(username));

CREATE TABLE IF NOT EXISTS user_languages (
  user_id       UUID     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language      TEXT     NOT NULL,
  goal_minutes  INTEGER  NOT NULL DEFAULT 60 CHECK (goal_minutes BETWEEN 0 AND 1440),
  position      SMALLINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, language)
);

-- What the goal of a day was, from each of these days on, so that the days before a change keep theirs. Before the first
-- row it was what that row says, and without any it has always been the one in user_languages.
CREATE TABLE IF NOT EXISTS daily_goals (
  user_id  UUID     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language TEXT     NOT NULL,
  day      DATE     NOT NULL,
  minutes  INTEGER  NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  PRIMARY KEY (user_id, language, day)
);

-- A day somebody works toward, such as an exam or a trip. Each has a card on Today.
CREATE TABLE IF NOT EXISTS goals (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language     TEXT        NOT NULL,
  name         TEXT        NOT NULL DEFAULT '',
  day          DATE        NOT NULL,
  -- What to have by then. Null for one that only shows where things are heading.
  hours        INTEGER     CHECK (hours BETWEEN 1 AND 100000),
  -- The day it counts from. Null for the first one in Zuke.
  since        DATE,
  -- From before that, added to the total.
  hours_before INTEGER     NOT NULL DEFAULT 0 CHECK (hours_before BETWEEN 0 AND 100000),
  -- What is left, spread over the days left, is the goal of each day. The one in user_languages comes back when it is over.
  sets_daily   BOOLEAN     NOT NULL DEFAULT false,
  shows_daily  BOOLEAN     NOT NULL DEFAULT true,
  shows_graph  BOOLEAN     NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (hours IS NOT NULL OR NOT sets_daily)
);
CREATE INDEX IF NOT EXISTS goals_user_idx ON goals (user_id, day);
CREATE UNIQUE INDEX IF NOT EXISTS goals_daily_idx ON goals (user_id, language) WHERE sets_daily;

-- Only hashes of session and API tokens are stored, so a leaked database
-- backup cannot be replayed as a login.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- False between a correct password and a correct second factor.
  verified     BOOLEAN     NOT NULL DEFAULT false,
  user_agent   TEXT        NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
-- The theme of this device alone. Empty while it has the one of the account.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS theme TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS graph_colors TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS appearance TEXT CHECK (appearance IN ('auto', 'light', 'dark'));

CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE IF NOT EXISTS login_failures (
  subject   TEXT        NOT NULL,
  failed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_failures_idx ON login_failures (subject, failed_at);
-- An attempt counts as failed until it turns out right, and is then taken back by this.
ALTER TABLE login_failures ADD COLUMN IF NOT EXISTS id BIGSERIAL;

-- A link that creates an account (user_id null) or resets a password.
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  created_by UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

-- An account made by single sign-on has no password, and signs in only through its provider.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- Sign-ins through an identity provider, found by the provider's own fixed name
-- for the person. Never by email or username, which a provider may let people change.
CREATE TABLE IF NOT EXISTS sso_identities (
  issuer       TEXT        NOT NULL,
  subject      TEXT        NOT NULL,
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- What the provider calls the person, shown in Settings only.
  label        TEXT        NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  PRIMARY KEY (issuer, subject),
  UNIQUE (user_id, issuer)
);
-- At first written the way the provider does, some with a slash at the end, where Settings did not find them.
UPDATE sso_identities s SET issuer = rtrim(issuer, '/') WHERE issuer LIKE '%/'
  AND NOT EXISTS (SELECT 1 FROM sso_identities o WHERE o.issuer = rtrim(s.issuer, '/') AND (o.subject = s.subject OR o.user_id = s.user_id));

CREATE TABLE IF NOT EXISTS api_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT        NOT NULL,
  token_hash   TEXT        NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS connections (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Whose log this fills. An admin may create one for somebody else.
  user_id        UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by     UUID        REFERENCES users(id) ON DELETE SET NULL,
  type           TEXT        NOT NULL,
  name           TEXT        NOT NULL,
  config         JSONB       NOT NULL DEFAULT '{}',
  -- Encrypted with APP_SECRET. Never sent to a browser.
  secret         TEXT,
  -- Whatever a source needs to remember between polls, such as a cursor.
  state          JSONB       NOT NULL DEFAULT '{}',
  enabled        BOOLEAN     NOT NULL DEFAULT true,
  -- May this connection reach private network addresses? Set only for
  -- connections made by an admin. See lib/net.ts.
  allow_private  BOOLEAN     NOT NULL DEFAULT false,
  last_polled_at TIMESTAMPTZ,
  last_ok_at     TIMESTAMPTZ,
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connections_user_idx ON connections (user_id);
-- Which delivery of saved words is at it, and until when it counts as alive.
ALTER TABLE connections ADD COLUMN IF NOT EXISTS delivering TEXT;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS delivering_until TIMESTAMPTZ;
-- Something was saved or removed meanwhile, so it has to look once more before it stops.
ALTER TABLE connections ADD COLUMN IF NOT EXISTS deliver_again BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS entries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- 'logged'  counts everywhere
  -- 'review'  language uncertain, waiting for the user
  -- 'skipped' another language. Kept two weeks so a wrong skip can be undone.
  status            TEXT        NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'review', 'skipped')),
  -- For 'review' this is the best guess, and may be null.
  language          TEXT,
  category          TEXT        NOT NULL CHECK (category IN ('watching', 'listening', 'reading', 'study', 'speaking')),
  title             TEXT        NOT NULL,
  -- Show, podcast, channel, or deck. What the "top titles" list groups by.
  series            TEXT,
  source            TEXT        NOT NULL,
  library           TEXT,
  url               TEXT,
  occurred_at       TIMESTAMPTZ NOT NULL,
  seconds           INTEGER     NOT NULL CHECK (seconds BETWEEN 0 AND 86400),
  -- True when nobody measured the time: a full runtime was assumed.
  estimated         BOOLEAN     NOT NULL DEFAULT false,
  -- A language code, 'none' for no subtitles, or null when unknown.
  subtitle_language TEXT,
  -- What the file claimed, kept even when a rule overrode it.
  tagged_language   TEXT,
  -- One plain sentence on how the language was decided.
  language_reason   TEXT,
  -- Things counted other than time, such as reviews, pages, or characters.
  units             INTEGER,
  unit_name         TEXT,
  notes             TEXT,
  -- Stable identifiers for the media itself (video id, rating key, item id), so
  -- a later feature can fetch its subtitles without guessing from the title.
  media_ref         JSONB       NOT NULL DEFAULT '{}',
  connection_id     UUID        REFERENCES connections(id) ON DELETE SET NULL,
  -- Unique per user. What makes re-importing the same thing harmless.
  external_id       TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- When it was skipped, which can be long after it was logged. Decides when it is cleared out.
ALTER TABLE entries ADD COLUMN IF NOT EXISTS skipped_at TIMESTAMPTZ;
-- The last running total its source reported, once that can differ from the time
-- shown because somebody corrected it. Null means they are the same.
ALTER TABLE entries ADD COLUMN IF NOT EXISTS reported INTEGER;
-- Where it was watched, only when somebody said so. Otherwise lib/places.ts works it out.
ALTER TABLE entries ADD COLUMN IF NOT EXISTS site TEXT;
-- Skipped because another language was picked on purpose, not because of a wrong tag. Null when nobody knows.
ALTER TABLE entries ADD COLUMN IF NOT EXISTS dub BOOLEAN;
-- A video whose source did not say which subtitles were on, so Review asks. Off once somebody answered or dismissed it.
ALTER TABLE entries ADD COLUMN IF NOT EXISTS asks_subtitles BOOLEAN NOT NULL DEFAULT false;
-- Links and the followed playlist used to share the name of an imported history.
UPDATE entries SET source = CASE WHEN external_id LIKE 'youtube-playlist:%' THEN 'youtube-playlist' ELSE 'link' END
  WHERE source = 'youtube' AND external_id IS DISTINCT FROM NULL AND external_id NOT LIKE 'youtube-import:%';
-- The browser extension names the site as the library. At first it left YouTube out.
UPDATE entries SET library = CASE category WHEN 'listening' THEN 'YouTube Music' ELSE 'YouTube' END
  WHERE source = 'browser' AND library IS NULL AND media_ref ? 'youtube';
-- Spotify's music and podcasts were not told apart at first.
UPDATE entries SET library = CASE series WHEN 'Songs on Spotify' THEN 'Spotify (Music)' ELSE 'Spotify (Podcasts)' END WHERE source = 'spotify' AND library IS NULL;
-- Each entry keeps the reason it was given, so reasons reworded since then are reworded here too.
UPDATE entries SET language_reason = CASE
    WHEN language_reason = 'You decided this one.' THEN 'Set by hand.'
    WHEN language_reason = 'You watched it in Zuke.' THEN 'Watched in Zuke.'
    WHEN language_reason LIKE 'Your rule %' THEN 'A rule ' || substr(language_reason, 11)
    ELSE regexp_replace(language_reason, '^You set the deck (.*) to this language\.$', 'The deck \1 is set to this language.')
  END
  WHERE language_reason IN ('You decided this one.', 'You watched it in Zuke.') OR language_reason LIKE 'Your rule %' OR language_reason LIKE 'You set the deck %';
CREATE UNIQUE INDEX IF NOT EXISTS entries_external_idx ON entries (user_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS entries_timeline_idx ON entries (user_id, status, occurred_at DESC);

-- What somebody keeps out of their time: one way they use a place, such as the
-- music on Spotify. Named as in lib/places.ts. The way is empty for what has no place.
CREATE TABLE IF NOT EXISTS uncounted (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place   TEXT NOT NULL,
  way     TEXT NOT NULL,
  PRIMARY KEY (user_id, place, way)
);
-- Reading in Zuke was once listed as only Zuke. Moved rather than renamed, since a restored backup can hold both.
WITH old AS (DELETE FROM uncounted WHERE place = 'Zuke' AND way = 'app' RETURNING user_id)
INSERT INTO uncounted (user_id, place, way) SELECT user_id, 'Books in Zuke', 'app' FROM old ON CONFLICT DO NOTHING;

-- Viewings deleted while their page may still be open and reporting. Cleared out after a week.
CREATE TABLE IF NOT EXISTS deleted_viewings (
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  external_id TEXT        NOT NULL,
  deleted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, external_id)
);
-- What its source had reported by then, so time that source adds to it later still counts.
-- Sources that list their past again and again are kept for good, with a deleted_at of infinity.
ALTER TABLE deleted_viewings ADD COLUMN IF NOT EXISTS seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deleted_viewings ADD COLUMN IF NOT EXISTS units INTEGER NOT NULL DEFAULT 0;

-- Overrides for what a file's audio tag says.
CREATE TABLE IF NOT EXISTS language_rules (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Null applies to every source.
  connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
  scope         TEXT NOT NULL CHECK (scope IN ('series', 'library')),
  value         TEXT NOT NULL,
  -- 'assume' treats the audio as `language` unless the file shows a real dub.
  action        TEXT NOT NULL CHECK (action IN ('assume', 'skip')),
  language      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (action = 'skip' OR language IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS language_rules_idx ON language_rules
  (user_id, scope, lower(value), COALESCE(connection_id, '00000000-0000-0000-0000-000000000000'));

-- Which subtitles to assume when a source does not say. A table of its own, because one show can have both kinds of answer.
CREATE TABLE IF NOT EXISTS subtitle_rules (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Null applies to every source.
  connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
  scope         TEXT NOT NULL CHECK (scope IN ('series', 'library')),
  value         TEXT NOT NULL,
  -- A language code, or 'none' for no subtitles.
  language      TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS subtitle_rules_idx ON subtitle_rules
  (user_id, scope, lower(value), COALESCE(connection_id, '00000000-0000-0000-0000-000000000000'));

-- Playback in progress. In the database rather than in memory so restarting the
-- worker halfway through a film does not lose the first half.
CREATE TABLE IF NOT EXISTS live_sessions (
  connection_id UUID             NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  key           TEXT             NOT NULL,
  started_at    TIMESTAMPTZ      NOT NULL,
  last_seen_at  TIMESTAMPTZ      NOT NULL,
  playing       BOOLEAN          NOT NULL,
  seconds       DOUBLE PRECISION NOT NULL DEFAULT 0,
  item          JSONB            NOT NULL,
  PRIMARY KEY (connection_id, key)
);

-- Bulk imports, worked through slowly so a large file does not hammer YouTube.
CREATE TABLE IF NOT EXISTS import_items (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url         TEXT        NOT NULL,
  title       TEXT,
  occurred_at TIMESTAMPTZ NOT NULL,
  attempts    SMALLINT    NOT NULL DEFAULT 0,
  retry_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  error       TEXT,
  UNIQUE (user_id, url, occurred_at)
);

-- Subtitles with timings, shared by everyone, keyed by what they belong to
-- ("youtube:<id>:ja").
CREATE TABLE IF NOT EXISTS transcripts (
  media_key  TEXT PRIMARY KEY,
  language   TEXT        NOT NULL,
  automatic  BOOLEAN     NOT NULL,
  lines      JSONB       NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Where it came from, for a file that did not come with the video.
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS origin TEXT;
-- Whether somebody chose that file, or pasted the text. One that was found would only be found again. Files from before this column may have been chosen.
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS picked BOOLEAN NOT NULL DEFAULT true;
-- Seconds to add to every line, set by hand.
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS shift REAL NOT NULL DEFAULT 0;
-- What was added to the media server for it: the id it has there, and of which version of the lines.
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS sent JSONB;

-- What YouTube said about videos and playlists, so that it is asked less often.
CREATE TABLE IF NOT EXISTS youtube_answers (
  key      TEXT PRIMARY KEY,
  answer   JSONB NOT NULL,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  until    TIMESTAMPTZ NOT NULL
);

-- Songs and music videos nobody has shared the words of, so that opening one again does not ask again for weeks.
CREATE TABLE IF NOT EXISTS missing_lyrics (
  media_key TEXT PRIMARY KEY,
  asked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- JMdict, loaded by the worker. `terms` holds every spelling and reading, which
-- is what a lookup searches.
CREATE TABLE IF NOT EXISTS dictionary_entries (
  id     INTEGER PRIMARY KEY,
  common BOOLEAN NOT NULL,
  data   JSONB   NOT NULL
);
CREATE TABLE IF NOT EXISTS dictionary_terms (
  term     TEXT    NOT NULL,
  entry_id INTEGER NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  PRIMARY KEY (term, entry_id)
);
-- How Japanese names in kanji are read, from JMnedict and db/names.tsv. `person` when
-- somebody can be called so, `people` is how many known people are, `given` how many of
-- them by first name, and `longer` how many other names begin with it. See lib/names.ts.
CREATE TABLE IF NOT EXISTS dictionary_names (
  name    TEXT    NOT NULL,
  reading TEXT    NOT NULL,
  person  BOOLEAN NOT NULL,
  people  INTEGER NOT NULL,
  longer  INTEGER NOT NULL,
  PRIMARY KEY (name, reading)
);
-- One row for each language, and one for the names.
CREATE TABLE IF NOT EXISTS dictionary_versions (
  language TEXT PRIMARY KEY,
  version  TEXT        NOT NULL,
  loaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Which version of the loader stored it. One stored by an older one is loaded
-- again, and answers until then.
ALTER TABLE dictionary_versions ADD COLUMN IF NOT EXISTS loader INTEGER NOT NULL DEFAULT 1;
-- When the worker last looked for a newer one.
ALTER TABLE dictionary_versions ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Japanese loaded before then lacks its first 9,516 words, lost by a bug in the
-- loader. Without its row, the worker loads it again, once.
DELETE FROM dictionary_versions WHERE language = 'ja' AND loaded_at < '2026-12-21 22:00+00';
-- The others, loaded before then, name an unusual form for many words, and
-- Chinese lacks nearly every simplified character that stands alone.
DELETE FROM dictionary_versions WHERE language <> 'ja' AND loaded_at < '2026-12-23 02:30+00';

-- Every language other than Japanese, from Wiktionary. Loaded by the worker for
-- the languages somebody studies. `key` is the spelling a lookup compares, with
-- case and optional marks removed. See lib/wiktionary.ts.
CREATE TABLE IF NOT EXISTS wiktionary_words (
  language TEXT    NOT NULL,
  id       INTEGER NOT NULL,
  key      TEXT    NOT NULL,
  word     TEXT    NOT NULL,
  reading  TEXT,
  data     JSONB   NOT NULL,
  PRIMARY KEY (language, id)
);

-- Inflected forms and other spellings, pointing at the word to look up instead.
CREATE TABLE IF NOT EXISTS wiktionary_forms (
  language TEXT NOT NULL,
  key      TEXT NOT NULL,
  word     TEXT NOT NULL,
  -- The key of that word, so the join can use its index.
  word_key TEXT NOT NULL,
  note     TEXT NOT NULL,
  PRIMARY KEY (language, key, word)
);

-- Looked for first, because CREATE INDEX IF NOT EXISTS waits for every write to
-- its table even when the index is there. The worker writes a whole dictionary in
-- one transaction, which can take minutes, and a site started meanwhile would
-- wait for it with the tables above locked, so nothing else would work either.
DO $$ BEGIN
  -- Loading the dictionary again deletes every entry, and each one deletes its
  -- terms. Without this, each of those 200,000 deletes reads the whole table.
  IF to_regclass('dictionary_terms_entry') IS NULL THEN
    CREATE INDEX dictionary_terms_entry ON dictionary_terms (entry_id);
  END IF;
  IF to_regclass('wiktionary_words_key_idx') IS NULL THEN
    CREATE INDEX wiktionary_words_key_idx ON wiktionary_words (language, key);
  END IF;
  -- The other way around: every form of a word, to find saved words in a transcript.
  IF to_regclass('wiktionary_forms_word_idx') IS NULL THEN
    CREATE INDEX wiktionary_forms_word_idx ON wiktionary_forms (language, word_key);
  END IF;
  -- Adding a column waits in the same way.
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'dictionary_names'::regclass AND attname = 'given') THEN
    ALTER TABLE dictionary_names ADD COLUMN given INTEGER NOT NULL DEFAULT 0;
  END IF;
  -- The word with its stress or its accent, as in сло́во. See lib/accents.ts.
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'wiktionary_words'::regclass AND attname = 'said') THEN
    ALTER TABLE wiktionary_words ADD COLUMN said TEXT;
  END IF;
END $$;

-- Words saved from a transcript, with the sentence they were heard in.
CREATE TABLE IF NOT EXISTS saved_words (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language   TEXT        NOT NULL,
  word       TEXT        NOT NULL,
  reading    TEXT,
  meaning    TEXT        NOT NULL DEFAULT '',
  sentence   TEXT        NOT NULL DEFAULT '',
  -- The word as it appears in the sentence, so a card can highlight it.
  matched    TEXT,
  title      TEXT,
  url        TEXT,
  image_url  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS saved_words_user_idx ON saved_words (user_id, created_at DESC);
-- One copy of a word from each sentence. 辛い read からい is another word than 辛い read つらい.
-- Copies from before this rule go first, keeping the oldest.
DO $$ BEGIN
  IF to_regclass('saved_words_each_idx') IS NULL THEN
    DELETE FROM saved_words w USING saved_words o
      WHERE (o.user_id, o.language, o.word, COALESCE(o.reading, ''), o.sentence) = (w.user_id, w.language, w.word, COALESCE(w.reading, ''), w.sentence) AND (o.created_at, o.id) < (w.created_at, w.id);
    -- Hashed, because a sentence can be longer than an index allows.
    CREATE UNIQUE INDEX saved_words_each_idx ON saved_words (user_id, language, word, COALESCE(reading, ''), md5(sentence));
  END IF;
END $$;
-- The same rule from when it left out the reading.
DROP INDEX IF EXISTS saved_words_once_idx;

-- Which saved words each flashcard app already has.
CREATE TABLE IF NOT EXISTS word_deliveries (
  word_id       UUID        NOT NULL REFERENCES saved_words(id) ON DELETE CASCADE,
  connection_id UUID        NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  -- Set when this one word was refused, such as a word the app does not know.
  error         TEXT,
  sent_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (word_id, connection_id)
);
-- What the app calls the card, to find it again. Null when it was not Zuke that made it, and for cards from before this was kept.
ALTER TABLE word_deliveries ADD COLUMN IF NOT EXISTS card TEXT;

-- Cards of removed words that the app still has. Kept until it can be reached.
CREATE TABLE IF NOT EXISTS card_removals (
  id            BIGSERIAL PRIMARY KEY,
  connection_id UUID        NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  card          TEXT,
  word          TEXT        NOT NULL,
  reading       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS card_removals_connection_idx ON card_removals (connection_id, id);

-- The deck picked for a word when it was saved, in one app. Null means that app's own choice.
ALTER TABLE saved_words ADD COLUMN IF NOT EXISTS deck_connection UUID REFERENCES connections(id) ON DELETE SET NULL;
ALTER TABLE saved_words ADD COLUMN IF NOT EXISTS deck TEXT;
-- Where in a video of a media server the sentence is said: connection, item, audio track, start and end in seconds.
-- For YouTube: the video's id, start and end.
ALTER TABLE saved_words ADD COLUMN IF NOT EXISTS heard_at JSONB;
-- No card goes out before then, because the sound for it is still being worked out. Cleared as soon as that is over.
ALTER TABLE saved_words ADD COLUMN IF NOT EXISTS card_after TIMESTAMPTZ;
-- Off for a word somebody does not want to see marked in transcripts and subtitles. The same for every copy of a word.
ALTER TABLE saved_words ADD COLUMN IF NOT EXISTS highlighted BOOLEAN NOT NULL DEFAULT true;
-- That sentence as it was said, an MP3 of about 50 KB. A table of its own, so that lists of words do not read it.
CREATE TABLE IF NOT EXISTS word_audio (
  word_id UUID PRIMARY KEY REFERENCES saved_words(id) ON DELETE CASCADE,
  audio   BYTEA,
  -- Why there is none.
  error   TEXT
);
-- The deck a card went into, as the app knows it, and its name then. Null for cards from before this was kept, until the next round fills it in.
ALTER TABLE word_deliveries ADD COLUMN IF NOT EXISTS deck TEXT;
ALTER TABLE word_deliveries ADD COLUMN IF NOT EXISTS deck_name TEXT;
ALTER TABLE card_removals ADD COLUMN IF NOT EXISTS deck TEXT;

-- Sentences to fetch from YouTube, for EXPERIMENTAL_YOUTUBE_AUDIO. In line until done_at is set, and kept a while after
-- that, so that a word saved again does not ask YouTube again. moment is the heard_at of the words that wait for it.
CREATE TABLE IF NOT EXISTS youtube_clips (
  moment   JSONB       NOT NULL,
  language TEXT        NOT NULL,
  audio    BYTEA,
  -- Why there is none.
  error    TEXT,
  tries    INTEGER     NOT NULL DEFAULT 0,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at  TIMESTAMPTZ,
  PRIMARY KEY (moment, language)
);

-- Why there was no backup last night, shown to admins. Holds one row, or none while all is well.
CREATE TABLE IF NOT EXISTS backup_trouble (
  id      INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  message TEXT NOT NULL
);

-- The newest version of Zuke there is, asked for once a day. Holds one row.
CREATE TABLE IF NOT EXISTS newest_release (
  id         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version    TEXT,
  checked_at TIMESTAMPTZ NOT NULL
);

-- Which words a transcript has, worked out once for each. `made_from` is the transcript's fetched_at, so another
-- subtitle file in its place is noticed, and `version` goes up when the words would come out differently.
-- Neither is tied to its transcript, or restoring a backup could not empty that table. The daily clean up removes what is left over.
CREATE TABLE IF NOT EXISTS vocabularies (
  media_key TEXT PRIMARY KEY,
  made_from TIMESTAMPTZ NOT NULL,
  version   INTEGER     NOT NULL
);
CREATE TABLE IF NOT EXISTS vocabulary_words (
  media_key TEXT    NOT NULL,
  -- JMdict's number for the word, which stays the same in every version of it.
  entry_id  INTEGER NOT NULL,
  word      TEXT    NOT NULL,
  reading   TEXT,
  meaning   TEXT    NOT NULL,
  -- Every time it is said: which line, from which letter, and how many.
  spots     INTEGER[] NOT NULL,
  PRIMARY KEY (media_key, entry_id)
);
CREATE INDEX IF NOT EXISTS vocabulary_words_entry_idx ON vocabulary_words (entry_id);

-- Cards of other apps that somebody remembers by now. `entry_id` is empty for one the dictionary does not have.
CREATE TABLE IF NOT EXISTS learned_cards (
  connection_id UUID NOT NULL,
  card          TEXT NOT NULL,
  entry_id      INTEGER,
  PRIMARY KEY (connection_id, card)
);
CREATE INDEX IF NOT EXISTS learned_cards_entry_idx ON learned_cards (entry_id);

-- What somebody said about a word themselves, which counts more than any card.
CREATE TABLE IF NOT EXISTS known_words (
  user_id  UUID    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_id INTEGER NOT NULL,
  known    BOOLEAN NOT NULL,
  said_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, entry_id)
);

-- Transcripts the worker still has to get, one at a time and YouTube's slowly, so that a word can be found in
-- everything somebody watched. One that is not to be had stays, and is asked for again much later.
CREATE TABLE IF NOT EXISTS wanted_transcripts (
  media_key TEXT PRIMARY KEY,
  -- Through whose connections to ask.
  user_id   UUID        NOT NULL,
  wanted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  tries     INTEGER     NOT NULL DEFAULT 0,
  retry_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------- books
-- Books and manga somebody added to read in Zuke. Their text is here, and so in
-- every backup. Their pictures are files, in a folder of BOOK_DIR named by id.
CREATE TABLE IF NOT EXISTS books (
  id        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind      TEXT        NOT NULL CHECK (kind IN ('text', 'manga')),
  title     TEXT        NOT NULL,
  series    TEXT,
  author    TEXT,
  language  TEXT        NOT NULL,
  -- Width and height of each picture, by its number. Those of a manga are its pages.
  pictures  JSONB       NOT NULL DEFAULT '[]',
  cover     INTEGER,
  -- Letters and digits in all of it.
  letters   INTEGER     NOT NULL DEFAULT 0,
  -- Where somebody is: a chapter, and in it a line, or for a manga a page.
  chapter   INTEGER     NOT NULL DEFAULT 0,
  place     INTEGER     NOT NULL DEFAULT 0,
  -- How much of the book comes before that, from 0 to 1.
  progress  REAL        NOT NULL DEFAULT 0,
  read_at   TIMESTAMPTZ,
  added_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS books_user ON books (user_id);

-- A manga is one chapter, and its lines are the text of its bubbles.
CREATE TABLE IF NOT EXISTS book_chapters (
  -- As the lists of words name it, beside the keys of transcripts.
  media_key TEXT           PRIMARY KEY,
  book_id   UUID           NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  number    INTEGER        NOT NULL,
  title     TEXT,
  lines     JSONB          NOT NULL,
  letters   INTEGER        NOT NULL DEFAULT 0,
  -- The lines or pages somebody has read, so that going back counts nothing twice.
  read      INT4MULTIRANGE NOT NULL DEFAULT '{}',
  made_at   TIMESTAMPTZ    NOT NULL DEFAULT now(),
  UNIQUE (book_id, number)
);

-- Decks somebody turned audio from videos on or off for, by the deck's key. One that is not here follows the deck around it. Where there is none, only decks in "Zuke" have it.
CREATE TABLE IF NOT EXISTS audio_decks (
  connection_id UUID    NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  deck          TEXT    NOT NULL,
  wanted        BOOLEAN NOT NULL,
  PRIMARY KEY (connection_id, deck)
);
-- The same for one saved word, whichever deck it is in. Null leaves it to the deck.
ALTER TABLE saved_words ADD COLUMN IF NOT EXISTS with_audio BOOLEAN;
-- Whether the card has it. Where the word says otherwise by now, the card is still to be changed. Null for cards from before this was kept.
ALTER TABLE word_deliveries ADD COLUMN IF NOT EXISTS with_audio BOOLEAN;
-- Whether the word has a form in its sentence for the card to explain. Null until somebody looked.
ALTER TABLE word_deliveries ADD COLUMN IF NOT EXISTS with_form BOOLEAN;

-- ------------------------------------------------------------------- saved
-- Videos and YouTube playlists somebody keeps on the Library page.
CREATE TABLE IF NOT EXISTS saved (
  user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- As lib/blocks.ts names them.
  item          TEXT        NOT NULL,
  -- The server a video is on. Without it there is nothing left to open.
  connection_id UUID        REFERENCES connections(id) ON DELETE CASCADE,
  title         TEXT        NOT NULL,
  -- The channel or the show.
  series        TEXT,
  seconds       INTEGER,
  -- What was in a playlist when it was last looked at, for when YouTube does not say.
  videos        JSONB,
  looked_at     TIMESTAMPTZ,
  saved_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item)
);

-- Playlists made in Zuke, of videos from anywhere.
CREATE TABLE IF NOT EXISTS playlists (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS playlists_user ON playlists (user_id);

CREATE TABLE IF NOT EXISTS playlist_items (
  playlist_id   UUID        NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  -- As lib/blocks.ts names them. One that holds several videos stays one item, so that it can be moved and taken out again as a whole.
  item          TEXT        NOT NULL,
  position      INTEGER     NOT NULL,
  connection_id UUID        REFERENCES connections(id) ON DELETE CASCADE,
  title         TEXT        NOT NULL,
  series        TEXT,
  seconds       INTEGER,
  -- What was in one that holds several when it was last looked at. Null for a single video.
  videos        JSONB,
  looked_at     TIMESTAMPTZ,
  PRIMARY KEY (playlist_id, item)
);

-- ------------------------------------------------- voice recordings on cards
-- Decks whose cards get a recording of their word. One inside another follows it until it is changed itself.
CREATE TABLE IF NOT EXISTS recorded_decks (
  connection_id UUID    NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  -- As the app knows it whatever it is called.
  deck          TEXT    NOT NULL,
  wanted        BOOLEAN NOT NULL,
  PRIMARY KEY (connection_id, deck)
);

-- The cards in those decks, and every card that Zuke added a recording to, so that it can take exactly those off again.
CREATE TABLE IF NOT EXISTS card_recordings (
  connection_id UUID        NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  card          TEXT        NOT NULL,
  deck          TEXT        NOT NULL,
  -- Anki makes several cards from one note.
  cards         INTEGER     NOT NULL DEFAULT 1,
  -- unread: only its number is known. waiting: for the recordings. had: it came with one. added: by Zuke.
  -- leaving: to be taken off again. refused: somebody took it off by hand, so it stays off.
  state         TEXT        NOT NULL DEFAULT 'unread' CHECK (state IN ('unread', 'waiting', 'had', 'added', 'leaving', 'refused')),
  -- What is to be said, as in recordings. Empty where the card does not settle it.
  says          TEXT[]      NOT NULL DEFAULT '{}',
  -- Tells whether what is on it has changed since.
  seen          TEXT,
  -- Not before this, after something went wrong with it.
  since         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, card)
);
CREATE INDEX IF NOT EXISTS card_recordings_state ON card_recordings (state) WHERE state <> 'added';

-- Recordings of single words, looked for once for everybody. Without sound, none was found so far.
CREATE TABLE IF NOT EXISTS recordings (
  -- The language, the word, its reading, "masu" for the polite form, and the number of its entry, as JSON.
  say      TEXT        PRIMARY KEY,
  audio    BYTEA,
  -- Where it is from, and who made it under which license.
  page     TEXT,
  credit   TEXT,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
