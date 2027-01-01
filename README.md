# SSBGS Discord bot

Discord bot for the board game community server.

**Intro threads:** when someone posts in the intro channel, the bot starts a
"Welcome, <name>!" thread on their message. The name comes from a line like
`Name: Connor (he/him)` (pronouns are dropped), or their Discord display name if
there isn't one. Replies and bot messages are ignored.

**Game nights:** for each game night in `GAME_NIGHTS`, at 11am Pacific that day by
default, the bot posts in that night's channel and starts a thread for the evening's meetup.

- **Suggest a game** on the post opens a short form. Each game gets a message in
  the thread; suggesting one that's already there adds you to it instead.
  The bot looks the name up on BoardGameGeek and adds the game's year, player count,
  length, complexity and a link, which Discord shows a preview of. If it found the
  wrong game, the person who suggested it can pick another match from a menu only
  they see.
- **I'd play** and **I can bring it** on each game add or remove your name. When
  the last name comes off, the game is removed.
- The post shows the five most wanted games and which ones still need a copy.

`GAME_NIGHTS` is a list of days and channel IDs, like `Thursday:123,Sunday:456:-6`.
The optional number at the end is the hour to post that one, in Pacific time (11 if
left out). 0 to 23 is an hour on the day itself, and a negative number is hours
before that day's midnight. So `11` is 11am that day, `-6` is 6pm the day before, and
`-30` is 6pm two days before. The earliest is `-144`, six days before.

If the bot was down at post time it posts when it's back, up to 5pm on the day (or
within the hour, for post hours of 5pm or later). The time zone and that limit are
set at the top of `src/features/gameNightSchedule.ts`. There's no
database: the names are read from the bot's own messages, so restarts lose nothing.

The lookup needs `BGG_API_TOKEN`, from <https://boardgamegeek.com/applications>.
Without it, or if BoardGameGeek is down, games are posted as typed.

`/gamenight` posts one right away in the current channel, for today or for the next
`day` you pick. Each channel gets one per date, so the schedule won't post a second.
Only people with the Manage Events permission can use it, unless you change that in
Server Settings → Integrations.

## Discord setup

1. Create an app at <https://discord.com/developers/applications>. Under **Bot**,
   reset and copy the token, and turn on **Message Content Intent** (the bot
   can't log in without it).
2. Invite it, replacing `APP_ID` with the Application ID:
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot+applications.commands&permissions=309237763072`
   (View Channels, Read Message History, Send Messages, Create Public Threads,
   Send Messages in Threads, Embed Links, Attach Files). If the bot is already in the server,
   opening the link again updates its permissions.
3. In Discord, turn on Developer Mode (Settings → Advanced), then right-click the
   intro channel → **Copy Channel ID**. Do the same for each game night channel.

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
