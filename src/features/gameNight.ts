import { fileURLToPath } from 'node:url';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  InteractionContextType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type AnyThreadChannel,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Message,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type TextChannel,
} from 'discord.js';
import type { Bgg, BggGame } from '../bgg.ts';
import {
  DAYS,
  gameNightThreadName,
  localTime,
  meetupToPost,
  nextDate,
  type Day,
  type GameNight,
} from './gameNightSchedule.ts';
import {
  cleanInput,
  formatSuggestion,
  isSameGame,
  join,
  parseSuggestion,
  toggle,
  withTopPicks,
  type GameInfo,
  type Role,
  type Suggestion,
} from './gameSuggestions.ts';

const CHECK_INTERVAL_MS = 5 * 60_000;
const SUGGEST_ID = 'game-night-suggest'; // followed by ":<meetup date>"
const TOGGLE_ID = 'game-night-toggle'; // followed by ":playing" or ":bringing"
const PICK_ID = 'game-night-pick'; // followed by ":<thread ID>:<message ID>"
const TYPED = 'typed:'; // a choice that's the name as typed, rather than a BoardGameGeek ID
const MAX_NAME_LENGTH = 80;
const BGG_INFO =
  'player count, play time, complexity and a link, which shows its picture';
const BGG_LOGO = fileURLToPath(new URL('../assets/powered_by_bgg.jpg', import.meta.url));

const command = new SlashCommandBuilder()
  .setName('meetup')
  .setDescription('Post a game meetup in this channel for people to suggest games')
  // Admins can open this up to others in Server Settings -> Integrations.
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('day')
      .setDescription('Which day it is (today if left out)')
      .addChoices(DAYS.map((day) => ({ name: day, value: day }))),
  );

/** Fetches the channel, failing with a clear message if it isn't set up right. */
async function fetchGameNightChannel(
  client: Client<true>,
  channelId: string,
): Promise<TextChannel> {
  const channel = await client.channels.fetch(channelId);
  if (channel?.type !== ChannelType.GuildText) {
    throw new Error(`Channel ${channelId} is not a server text channel`);
  }
  const missing = channel.permissionsFor(client.user)?.missing([
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.CreatePublicThreads,
    PermissionFlagsBits.SendMessagesInThreads,
    PermissionFlagsBits.EmbedLinks, // for the BoardGameGeek previews
  ]);
  if (!missing || missing.length > 0) {
    throw new Error(`Missing permissions in #${channel.name}: ${missing?.join(', ') ?? 'unknown'}`);
  }
  return channel;
}

/** Looks in Discord itself, so restarts don't cause duplicates. */
async function findThread(
  channel: TextChannel,
  name: string,
): Promise<AnyThreadChannel | undefined> {
  const isMatch = (thread: { name: string; ownerId: string | null }) =>
    thread.name === name && thread.ownerId === channel.client.user.id;
  const active = await channel.threads.fetchActive();
  const match = active.threads.find(isMatch);
  if (match) return match;
  const archived = await channel.threads.fetchArchived({ limit: 100 });
  return archived.threads.find(isMatch);
}

/** BoardGameGeek's terms ask for their logo, linked to their site, where their data is used. */
function bggCredit(channel: TextChannel) {
  const embed = new EmbedBuilder().setDescription(
    "Just type a game's name, and I'll look it up on [BoardGameGeek](https://boardgamegeek.com) " +
      `and add ${BGG_INFO}.`,
  );
  const canAttach = channel
    .permissionsFor(channel.client.user)
    ?.has(PermissionFlagsBits.AttachFiles);
  if (!canAttach) {
    console.warn(`No Attach Files permission in #${channel.name}, so leaving out the BGG logo`);
    return { embeds: [embed] };
  }
  return {
    embeds: [embed.setImage('attachment://powered_by_bgg.jpg')],
    files: [new AttachmentBuilder(BGG_LOGO, { name: 'powered_by_bgg.jpg' })],
  };
}

async function postGameNight(
  channel: TextChannel,
  meetupDate: string,
  usesBgg: boolean,
): Promise<void> {
  const name = gameNightThreadName(meetupDate);
  const message = await channel.send({
    content:
      `## 🎲 ${name}\n` +
      'What do you want to play? Press the button to suggest a game, whether or not you own it. ' +
      "Then open the thread and press ✋ on every game you'd be up for.",
    ...(usesBgg ? bggCredit(channel) : {}),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${SUGGEST_ID}:${meetupDate}`)
          .setLabel('Suggest a game')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  });
  try {
    await message.startThread({
      name,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    });
  } catch (error) {
    // Without a thread the next check would post again, so don't leave this one.
    await message.delete();
    throw error;
  }
  console.log(`Posted "${name}" in #${channel.name}`);
}

async function runCommand(
  interaction: ChatInputCommandInteraction,
  usesBgg: boolean,
): Promise<void> {
  const now = new Date();
  const day = interaction.options.getString('day') as Day | null;
  const meetupDate = day ? nextDate(day, now) : localTime(now).date;
  try {
    const channel = await fetchGameNightChannel(interaction.client, interaction.channelId);
    const existing = await findThread(channel, gameNightThreadName(meetupDate));
    if (existing) {
      await interaction.editReply(`There's already one for that day: ${existing.url}`);
      return;
    }
    await postGameNight(channel, meetupDate, usesBgg);
    await interaction.editReply('Posted!');
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    await interaction.editReply(`I couldn't post here. ${reason}`);
    throw error;
  }
}

async function showSuggestionForm(
  interaction: ButtonInteraction,
  usesBgg: boolean,
): Promise<void> {
  const meetupDate = interaction.customId.split(':')[1] ?? '';
  if (meetupDate < localTime(new Date()).date) {
    await interaction.reply({
      content: 'That meetup is over. Look for the next one!',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const form = new ModalBuilder().setCustomId(interaction.customId).setTitle('Suggest a game');
  if (usesBgg) {
    // Forms can't show images, so the logo is on the post instead.
    form.addTextDisplayComponents((text) =>
      text.setContent(
        `I'll look the game up on BoardGameGeek and add ${BGG_INFO}. ` +
          'If I find the wrong one, you can change it after.\n-# Powered by BGG',
      ),
    );
  }
  await interaction.showModal(
    form.addLabelComponents(
      new LabelBuilder()
        .setLabel('Game')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('game')
            .setStyle(TextInputStyle.Short)
            .setMaxLength(MAX_NAME_LENGTH),
        ),
      new LabelBuilder()
        .setLabel('Can you bring it?')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId('bringing')
            .addOptions(
              { label: "Yes, I'll bring it", value: 'yes' },
              { label: 'No, I just want to play it', value: 'no' },
            ),
        ),
      new LabelBuilder()
        .setLabel('Anything else?')
        .setDescription('Which expansions, why you love it...')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('note')
            .setStyle(TextInputStyle.Short)
            .setMaxLength(200)
            .setRequired(false),
        ),
    ),
  );
}

/**
 * Only use this with names in it to edit a message, since edits don't notify
 * anyone. Sending it would ping everyone named.
 */
function suggestionMessage(suggestion: Suggestion) {
  return {
    content: formatSuggestion(suggestion),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${TOGGLE_ID}:playing`)
          .setLabel("I'd play")
          .setEmoji('✋')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`${TOGGLE_ID}:bringing`)
          .setLabel('I can bring it')
          .setEmoji('📦')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    // Discord only includes the details of users allowed here. Without them, apps
    // that haven't already loaded someone show "unknown user" instead of a name.
    allowedMentions: {
      parse: [],
      users: [...new Set([...suggestion.bringing, ...suggestion.playing])],
    },
  };
}

type PostedSuggestion = Suggestion & { message: Message<true>; url: string };

/** Every suggestion in the thread, oldest first. */
async function fetchSuggestions(thread: AnyThreadChannel): Promise<PostedSuggestion[]> {
  const found: PostedSuggestion[] = [];
  let before: string | undefined;
  while (true) {
    const page = await thread.messages.fetch({ limit: 100, before });
    for (const message of page.values()) {
      if (message.author.id !== thread.client.user.id) continue;
      const suggestion = parseSuggestion(message.content);
      if (suggestion) found.push({ ...suggestion, message, url: message.url });
    }
    before = page.lastKey();
    if (page.size < 100) return found.reverse();
  }
}

async function updateTopPicks(thread: AnyThreadChannel): Promise<void> {
  const post = await thread.fetchStarterMessage({ force: true });
  if (!post) return;
  const content = withTopPicks(post.content, await fetchSuggestions(thread));
  if (content !== post.content) await post.edit({ content });
}

// Changes look at what's in Discord and then update it, so they run one at a
// time. Otherwise two people clicking together could overwrite each other.
let lastChange: Promise<unknown> = Promise.resolve();
function inOrder<T>(change: () => Promise<T>): Promise<T> {
  const result = lastChange.then(change);
  lastChange = result.catch(() => {});
  return result;
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function toGameInfo({ name, link, details }: BggGame): GameInfo {
  return { game: cleanInput(shorten(name, MAX_NAME_LENGTH)), link, details };
}

/** BoardGameGeek being down shouldn't stop anyone suggesting a game. */
async function tryBgg<T>(lookup: Promise<T> | undefined): Promise<T | undefined> {
  try {
    return await lookup;
  } catch (error) {
    console.error('BoardGameGeek lookup failed:', error);
    return undefined;
  }
}

/** Posts the game, or adds the person to it if it's already on the list. */
async function postOrJoin(
  thread: AnyThreadChannel,
  info: GameInfo,
  note: string,
  bringing: boolean,
  userId: string,
  ignoreMessageId?: string,
): Promise<{ message: Message; joined: boolean }> {
  const existing = (await fetchSuggestions(thread)).find(
    (suggestion) => suggestion.message.id !== ignoreMessageId && isSameGame(suggestion, info),
  );
  if (existing) {
    await existing.message.edit(suggestionMessage(join(existing, userId, bringing, info)));
    return { message: existing.message, joined: true };
  }
  // Post it without names, then edit them in, so nobody gets pinged.
  const suggestion: Suggestion = { ...info, note, bringing: [], playing: [] };
  const message = await thread.send(suggestionMessage(suggestion));
  await message.edit(suggestionMessage(join(suggestion, userId, bringing, info)));
  return { message, joined: false };
}

/** A menu for swapping the game we picked for another one the search found. */
function otherMatches(message: Message, typed: string, others: BggGame[]) {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${PICK_ID}:${message.channelId}:${message.id}`)
      .setPlaceholder('Not the right game? Pick another')
      .addOptions(
        ...others.map(({ id, name, details, isExpansion }) => ({
          label: shorten(name, 100),
          value: id,
          description:
            shorten([isExpansion && 'Expansion', details].filter(Boolean).join(' · '), 100) ||
            undefined,
        })),
        {
          label: 'None of these',
          value: `${TYPED}${typed}`,
          description: shorten(`Just call it "${typed}"`, 100),
        },
      ),
  );
}

async function addSuggestion(
  interaction: ModalSubmitInteraction,
  bgg: Bgg | undefined,
): Promise<void> {
  const typed = interaction.fields.getTextInputValue('game').replace(/\s+/g, ' ').trim();
  const note = cleanInput(interaction.fields.getTextInputValue('note'));
  const bringing = interaction.fields.getStringSelectValues('bringing')[0] === 'yes';
  const userId = interaction.user.id;

  // Look it up before waiting in line, so a slow reply doesn't hold up anyone else.
  const matches = await tryBgg(bgg?.search(typed));
  const [best, ...others] = matches ?? [];
  const info = best ? toGameInfo(best) : { game: cleanInput(typed), link: '', details: '' };

  let problem = '';
  if (bgg && !best) {
    problem = matches
      ? "\nI couldn't find it on BoardGameGeek, so it has no details. Check the spelling, or try its full name."
      : "\nI couldn't reach BoardGameGeek, so it has no details. To add them, suggest it again later.";
  }

  await inOrder(async () => {
    let thread;
    try {
      // A thread started from a message has the same ID as that message.
      thread = await interaction.client.channels.fetch(interaction.message?.id ?? '');
      if (!thread?.isThread()) throw new Error('Game night thread not found');
      const { message, joined } = await postOrJoin(thread, info, note, bringing, userId);
      await interaction.editReply({
        content:
          (joined
            ? `**${info.game}** is already on the list, so I added you to it: `
            : `Added **${info.game}**: `) +
          message.url +
          problem,
        components: best ? [otherMatches(message, typed, others)] : [],
      });
    } catch (error) {
      await interaction.editReply('Sorry, something went wrong adding that game.');
      throw error;
    }
    await updateTopPicks(thread);
  });
}

/** Moves someone from the game we picked for them to the one they meant. */
async function pickOtherMatch(
  interaction: StringSelectMenuInteraction,
  bgg: Bgg | undefined,
): Promise<void> {
  const [, threadId = '', messageId = ''] = interaction.customId.split(':');
  const choice = interaction.values[0] ?? '';
  const userId = interaction.user.id;
  let info: GameInfo;
  if (choice.startsWith(TYPED)) {
    info = { game: cleanInput(choice.slice(TYPED.length)), link: '', details: '' };
  } else {
    const game = await tryBgg(bgg?.get(choice));
    if (!game) {
      await interaction.followUp({
        content: "I couldn't reach BoardGameGeek. Try again in a bit.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    info = toGameInfo(game);
  }

  await inOrder(async () => {
    let thread;
    try {
      thread = await interaction.client.channels.fetch(threadId);
      if (!thread?.isThread()) throw new Error('Game night thread not found');
      const posted = (await fetchSuggestions(thread)).find(({ message }) => message.id === messageId);
      if (!posted || ![...posted.playing, ...posted.bringing].includes(userId)) {
        await interaction.editReply({
          content: "You're no longer on that game, so there's nothing to change.",
          components: [],
        });
        return;
      }
      const without = (ids: string[]) => ids.filter((id) => id !== userId);
      const left = {
        ...posted,
        playing: without(posted.playing),
        bringing: without(posted.bringing),
      };
      const isEmpty = left.playing.length === 0 && left.bringing.length === 0;
      const { message } = await postOrJoin(
        thread,
        info,
        isEmpty ? posted.note : '', // if others are on it, the note may not be theirs
        posted.bringing.includes(userId),
        userId,
        messageId,
      );
      // Others who joined the first game stay on it.
      if (isEmpty) await posted.message.delete();
      else await posted.message.edit(suggestionMessage(left));
      await interaction.editReply({
        content: `Changed it to **${info.game}**: ${message.url}`,
        components: [],
      });
    } catch (error) {
      await interaction.editReply({
        content: 'Sorry, something went wrong changing that game.',
        components: [],
      });
      throw error;
    }
    await updateTopPicks(thread);
  });
}

async function toggleRole(interaction: ButtonInteraction): Promise<void> {
  const role: Role = interaction.customId === `${TOGGLE_ID}:bringing` ? 'bringing' : 'playing';
  const message = await interaction.message.fetch(true);
  const suggestion = parseSuggestion(message.content);
  if (!suggestion) return;
  const updated = toggle(suggestion, role, interaction.user.id);
  if (updated.playing.length === 0 && updated.bringing.length === 0) {
    await message.delete(); // nobody's left on it, so take the game off the list
  } else {
    await message.edit(suggestionMessage(updated));
  }
  if (message.channel.isThread()) await updateTopPicks(message.channel);
}

/** Posts this game night whenever it's due. */
async function startSchedule(
  client: Client<true>,
  { day, channelId, postHour }: GameNight,
  usesBgg: boolean,
): Promise<void> {
  let lastPosted: string | undefined;

  async function check(): Promise<void> {
    const meetupDate = meetupToPost(day, postHour, new Date());
    if (!meetupDate || meetupDate === lastPosted) return;
    const channel = await fetchGameNightChannel(client, channelId);
    if (!(await findThread(channel, gameNightThreadName(meetupDate)))) {
      await postGameNight(channel, meetupDate, usesBgg);
    }
    lastPosted = meetupDate;
  }
  const runCheck = () =>
    inOrder(check).catch((error) => console.error(`Failed to post ${day} game night:`, error));

  try {
    // Log setup mistakes at startup instead of when the first post is due.
    const channel = await fetchGameNightChannel(client, channelId);
    console.log(`Posting ${day} game nights in #${channel.name}`);
  } catch (error) {
    console.error(`${day} game night setup problem:`, error);
  }
  setInterval(runCheck, CHECK_INTERVAL_MS);
  await runCheck();
}

/** Without `bgg`, games are posted as typed, with no details. */
export function registerGameNight(
  client: Client,
  gameNights: GameNight[],
  bgg: Bgg | undefined,
): void {
  client.once(Events.ClientReady, (readyClient) => {
    // Replaces the whole list, which also removes commands that were renamed.
    readyClient.application.commands.set([command]).catch((error) => {
      console.error('Failed to register /meetup:', error);
    });
    if (gameNights.length === 0) console.log('GAME_NIGHTS is not set, so none are scheduled');
    for (const gameNight of gameNights) void startSchedule(readyClient, gameNight, Boolean(bgg));
  });

  client.on(Events.InteractionCreate, (interaction) => {
    let handled: Promise<void> | undefined;
    if (interaction.isButton() && interaction.customId.startsWith(`${SUGGEST_ID}:`)) {
      handled = showSuggestionForm(interaction, Boolean(bgg));
    } else if (interaction.isButton() && interaction.customId.startsWith(`${TOGGLE_ID}:`)) {
      // Acknowledge right away: Discord only waits 3 seconds.
      handled = interaction.deferUpdate().then(() => inOrder(() => toggleRole(interaction)));
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith(`${SUGGEST_ID}:`)) {
      handled = interaction
        .deferReply({ flags: MessageFlags.Ephemeral })
        .then(() => addSuggestion(interaction, bgg));
    } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith(`${PICK_ID}:`)) {
      handled = interaction.deferUpdate().then(() => pickOtherMatch(interaction, bgg));
    } else if (interaction.isChatInputCommand() && interaction.commandName === command.name) {
      handled = interaction
        .deferReply({ flags: MessageFlags.Ephemeral })
        .then(() => inOrder(() => runCommand(interaction, Boolean(bgg))));
    }
    handled?.catch((error) => console.error('Failed to handle game night interaction:', error));
  });
}
