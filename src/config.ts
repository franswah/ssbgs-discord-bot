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
  // Optional: game night posts are off without it.
  gameNightChannelId: process.env.GAME_NIGHT_CHANNEL_ID?.trim(),
};
