import {
  Events,
  MessageType,
  PermissionFlagsBits,
  ThreadAutoArchiveDuration,
  type Client,
  type Message,
} from 'discord.js';

/**
 * Only top-level messages from people count as intros. Replies, bot posts, and
 * system messages (joins, pins, "started a thread") are ignored.
 */
export function isIntro(
  message: { channelId: string; type: MessageType; author: { bot: boolean } },
  introChannelId: string,
): boolean {
  return (
    message.channelId === introChannelId &&
    message.type === MessageType.Default &&
    !message.author.bot
  );
}

// "Name: Connor", optionally with markdown around either part, a bullet or
// quote in front, or a label like "Name (pronouns):".
const NAME_LINE = /^[\s>*_#•-]*name\s*(?:\([^)]*\))?[\s*_]*[::](.*)$/i;
// Pronouns written without parentheses: "Connor he/him", "Connor - she/they".
const BARE_PRONOUNS = /[\s,|–—-]+(?:he|him|she|her|they|them|it|xe|ze|any)\s*\/.*$/i;

/** Finds the name in an intro's "Name:" line, without any pronouns. */
export function parseName(content: string): string | undefined {
  for (const line of content.split(/\r?\n/)) {
    const value = NAME_LINE.exec(line)?.[1];
    if (value === undefined) continue;
    const name = value
      .replace(/[(\[].*$/, '')
      .replace(BARE_PRONOUNS, '')
      .replace(/^[\s*_]+|[\s*_,|–—-]+$/g, '');
    if (name) return name;
  }
  return undefined;
}

export function threadName(name: string): string {
  return `Welcome, ${name}!`.slice(0, 100); // Discord's limit
}

async function startIntroThread(message: Message): Promise<void> {
  const name =
    parseName(message.cleanContent) ?? message.member?.displayName ?? message.author.displayName;
  await message.startThread({
    name: threadName(name),
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
  });
  console.log(`Started intro thread for message ${message.id}`);
}

/** Log setup mistakes at startup instead of when the first intro is posted. */
async function checkSetup(client: Client<true>, channelId: string): Promise<void> {
  const channel = await client.channels.fetch(channelId);
  if (!channel || channel.isDMBased()) {
    throw new Error(`INTRO_CHANNEL_ID ${channelId} is not a server channel`);
  }
  const missing = channel.permissionsFor(client.user)?.missing([
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.CreatePublicThreads,
  ]);
  if (!missing || missing.length > 0) {
    throw new Error(`Missing permissions in #${channel.name}: ${missing?.join(', ') ?? 'unknown'}`);
  }
  console.log(`Watching #${channel.name} for intros`);
}

export function registerIntroThreads(client: Client, introChannelId: string): void {
  client.once(Events.ClientReady, (readyClient) => {
    checkSetup(readyClient, introChannelId).catch((error) => {
      console.error('Intro threads setup problem:', error);
    });
  });

  client.on(Events.MessageCreate, (message) => {
    if (!isIntro(message, introChannelId)) return;
    startIntroThread(message).catch((error) => {
      console.error(`Failed to start intro thread for message ${message.id}:`, error);
    });
  });
}
