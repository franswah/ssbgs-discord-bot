import { Client, Events, GatewayIntentBits } from 'discord.js';
import { config } from './config.ts';
import { registerGameNight } from './features/gameNight.ts';
import { registerIntroThreads } from './features/introThreads.ts';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    // Privileged: must also be enabled in the Developer Portal, or login fails.
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});
client.on(Events.Error, (error) => console.error('Discord client error:', error));

registerIntroThreads(client, config.introChannelId);
registerGameNight(client, config.gameNights, config.gameNightPostHour);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await client.destroy();
    process.exit(0);
  });
}

await client.login(config.token);
