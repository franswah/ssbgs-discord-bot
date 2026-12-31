# SSBGS Discord bot

Discord bot for the board game community server.

**Intro threads:** when someone posts in the intro channel, the bot starts a
"Welcome, <name>!" thread on their message. The name comes from a line like
`Name: Connor (he/him)` (pronouns are dropped), or their Discord display name if
there isn't one. Replies and bot messages are ignored.

**Game night:** every Thursday at 12pm Pacific, the bot posts in the game night
channel and starts a thread for that evening's meetup.

- **Suggest a game** on the post opens a short form. Each game gets a message in
  the thread; suggesting one that's already there adds you to it instead.
  With a BoardGameGeek link, the title links to the game's page and Discord shows
  a preview of it.
- **I'd play** and **I can bring it** on each game add or remove your name. When
  the last name comes off, the game is removed.
- The post shows the five most wanted games and which ones still need a copy.

If the bot was down at noon it posts when it's back, up to 5pm. The schedule is
set at the top of `src/features/gameNight.ts`. There's no database: the names are
read from the bot's own messages, so restarts lose nothing.

## Discord setup

1. Create an app at <https://discord.com/developers/applications>. Under **Bot**,
   reset and copy the token, and turn on **Message Content Intent** (the bot
   can't log in without it).
2. Invite it, replacing `APP_ID` with the Application ID:
   `https://discord.com/oauth2/authorize?client_id=1587723953215111240&scope=bot&permissions=309237730304`
   (View Channels, Read Message History, Send Messages, Create Public Threads,
   Send Messages in Threads, Embed Links). If the bot is already in the server,
   opening the link again updates its permissions.
3. In Discord, turn on Developer Mode (Settings → Advanced), then right-click the
   intro channel → **Copy Channel ID**. Do the same for the game night channel.

## Run locally

Needs Node 24+.

```bash
npm install
cp .env.example .env   # fill in the values
npm run dev
```

Checks: `npm run typecheck` and `npm test`.

## Deploy

Pushing to `main` deploys to `/srv/apps/ssbgs-discord-bot` on the VPS. Add these
GitHub Actions secrets first:

| Secret | Value |
|---|---|
| `DEPLOY_KEY` | Private deploy key (same as the other apps) |
| `DEPLOY_HOST` | Server IP |
| `SERVER_ENV_PROD` | Full contents of the production `.env` |

The bot has no port or domain, so it doesn't need an entry in the VPS repo's
`apps:` list. The deploy creates its directory.

Logs, on the server: `cd /srv/apps/ssbgs-discord-bot && docker compose logs -f`

Stop any local copy when the deployed one is running if both use the same token,
otherwise both will respond to each intro.

## Adding features

Add a file in `src/features/` that exports a `register…(client)` function, and
call it from `src/index.ts`.
