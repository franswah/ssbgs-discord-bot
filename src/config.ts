import { parseGameNights, parsePostHour } from './features/gameNightSchedule.ts';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable ${name} (see .env.example)`);
  }
  return value;
}

export const config = {
  token: required('DISCORD_TOKEN'),
  introChannelId: required('INTRO_CHANNEL_ID'),
  // Optional: without it, game nights are only posted by /gamenight.
  gameNights: parseGameNights(process.env.GAME_NIGHTS ?? ''),
  gameNightPostHour: parsePostHour(process.env.GAME_NIGHT_POST_HOUR ?? ''),
};
