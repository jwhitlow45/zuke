# Anki for Zuke

[Anki](https://apps.ankiweb.net) without a screen, for [Zuke](https://hub.docker.com/r/jwhitlow45/zuke), a self-hosted immersion tracker for language learners. With it, saved words and reviews sync with AnkiWeb while no computer is on, and the cards can be studied inside Zuke.

It is part of Zuke's compose file, and off by default:

```sh
echo "COMPOSE_PROFILES=anki" >> .env
docker compose up -d
```

Then an admin opens Settings, Sources, Anki in Zuke, and signs in with an AnkiWeb account.

- It holds one person's cards and needs about 250 MB of memory.
- It has the add-ons [AnkiConnect](https://ankiweb.net/shared/info/2055492159) and Zuke's own. Neither asks who is calling, and no port is published. Whoever can reach this container can read and delete every card.
- The tags are the same as [Zuke's](https://hub.docker.com/r/jwhitlow45/zuke), and the two belong together.

More about it is [on GitHub](https://github.com/jwhitlow45/zuke/blob/main/docs/flashcards.md#anki-without-a-computer). Zuke is not made or endorsed by Anki.
