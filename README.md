# SSBGS Discord bot

Discord bot for the board game community server.

**Intro threads:** when someone posts in the intro channel, the bot starts a
"Welcome, <name>!" thread on their message. The name comes from a line like
`Name: Connor (he/him)` (pronouns are dropped), or their Discord display name if
there isn't one. Replies and bot messages are ignored.

## Discord setup

1. Create an app at <https://discord.com/developers/applications>. Under **Bot**,
   reset and copy the token, and turn on **Message Content Intent** (the bot
   can't log in without it).
2. Invite it, replacing `APP_ID` with the Application ID:
   `https://discord.com/oauth2/authorize?client_id=1587723953215111240&scope=bot&permissions=34359804928`
   (View Channels, Read Message History, Create Public Threads).
3. In Discord, turn on Developer Mode (Settings → Advanced), then right-click the
   intro channel → **Copy Channel ID**.

## Run locally

Needs Node 24+.

```bash
npm install
cp .env.example .env   # fill in both values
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
