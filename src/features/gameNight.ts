import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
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
  type TextChannel,
} from 'discord.js';
import {
  DAYS,
  gameNightHeading,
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
  join,
  parseBggLink,
  parseSuggestion,
  toggle,
  withTopPicks,
  type Role,
  type Suggestion,
} from './gameSuggestions.ts';

const CHECK_INTERVAL_MS = 5 * 60_000;
const SUGGEST_ID = 'game-night-suggest'; // followed by ":<meetup date>"
const TOGGLE_ID = 'game-night-toggle'; // followed by ":playing" or ":bringing"

const command = new SlashCommandBuilder()
  .setName('gamenight')
  .setDescription('Post a game night in this channel for people to suggest games')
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

async function postGameNight(channel: TextChannel, meetupDate: string): Promise<void> {
  const name = gameNightThreadName(meetupDate);
  const message = await channel.send({
    content:
      `## 🎲 ${gameNightHeading(meetupDate, new Date())}\n` +
      'What do you want to play? Press the button to suggest a game, whether or not you own it. ' +
      "Then open the thread and press ✋ on every game you'd be up for.",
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

async function runCommand(interaction: ChatInputCommandInteraction): Promise<void> {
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
    await postGameNight(channel, meetupDate);
    await interaction.editReply('Posted!');
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    await interaction.editReply(`I couldn't post here. ${reason}`);
    throw error;
  }
}

async function showSuggestionForm(interaction: ButtonInteraction): Promise<void> {
  const meetupDate = interaction.customId.split(':')[1] ?? '';
  if (meetupDate < localTime(new Date()).date) {
    await interaction.reply({
      content: 'That game night is over. Look for the next one!',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(interaction.customId)
      .setTitle('Suggest a game')
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('Game')
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId('game')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(80),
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
          .setLabel('BoardGameGeek link')
          .setDescription("Paste the game's page to show its picture")
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId('link')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('https://boardgamegeek.com/boardgame/...')
              .setMaxLength(200)
              .setRequired(false),
          ),
        new LabelBuilder()
          .setLabel('Anything else?')
          .setDescription('Player count, length, happy to teach...')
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

async function addSuggestion(interaction: ModalSubmitInteraction): Promise<void> {
  const game = cleanInput(interaction.fields.getTextInputValue('game'));
  const note = cleanInput(interaction.fields.getTextInputValue('note'));
  const linkInput = interaction.fields.getTextInputValue('link').trim();
  const link = parseBggLink(linkInput) ?? '';
  // Still add the game, so a bad link doesn't cost them the rest of the form.
  const linkProblem =
    linkInput && !link
      ? "\nI left out the link because it isn't a BoardGameGeek game page. To add one, suggest the game again with the right link."
      : '';
  const bringing = interaction.fields.getStringSelectValues('bringing')[0] === 'yes';
  const userId = interaction.user.id;
  let thread;
  try {
    // A thread started from a message has the same ID as that message.
    thread = await interaction.client.channels.fetch(interaction.message?.id ?? '');
    if (!thread?.isThread()) throw new Error('Game night thread not found');

    const existing = (await fetchSuggestions(thread)).find(
      (suggestion) => suggestion.game.toLowerCase() === game.toLowerCase(),
    );
    if (existing) {
      const { message } = existing;
      await message.edit(suggestionMessage(join(existing, userId, bringing, link)));
      await interaction.editReply(
        `Already on the list, so I added you to it: ${message.url}${linkProblem}`,
      );
    } else {
      // Post it without names, then edit them in, so nobody gets pinged.
      const suggestion: Suggestion = { game, note, link, bringing: [], playing: [] };
      const message = await thread.send(suggestionMessage(suggestion));
      await message.edit(suggestionMessage(join(suggestion, userId, bringing, link)));
      await interaction.editReply(`Added: ${message.url}${linkProblem}`);
    }
  } catch (error) {
    await interaction.editReply('Sorry, something went wrong adding that game.');
    throw error;
  }
  await updateTopPicks(thread);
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
async function startSchedule(client: Client<true>, { day, channelId }: GameNight): Promise<void> {
  let lastPosted: string | undefined;

  async function check(): Promise<void> {
    const meetupDate = meetupToPost(day, new Date());
    if (!meetupDate || meetupDate === lastPosted) return;
    const channel = await fetchGameNightChannel(client, channelId);
    if (!(await findThread(channel, gameNightThreadName(meetupDate)))) {
      await postGameNight(channel, meetupDate);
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

export function registerGameNight(client: Client, gameNights: GameNight[]): void {
  client.once(Events.ClientReady, (readyClient) => {
    readyClient.application.commands.create(command).catch((error) => {
      console.error('Failed to register /gamenight:', error);
    });
    if (gameNights.length === 0) console.log('GAME_NIGHTS is not set, so none are scheduled');
    for (const gameNight of gameNights) void startSchedule(readyClient, gameNight);
  });

  client.on(Events.InteractionCreate, (interaction) => {
    let handled: Promise<void> | undefined;
    if (interaction.isButton() && interaction.customId.startsWith(`${SUGGEST_ID}:`)) {
      handled = showSuggestionForm(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith(`${TOGGLE_ID}:`)) {
      // Acknowledge right away: Discord only waits 3 seconds.
      handled = interaction.deferUpdate().then(() => inOrder(() => toggleRole(interaction)));
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith(`${SUGGEST_ID}:`)) {
      handled = interaction
        .deferReply({ flags: MessageFlags.Ephemeral })
        .then(() => inOrder(() => addSuggestion(interaction)));
    } else if (interaction.isChatInputCommand() && interaction.commandName === command.name) {
      handled = interaction
        .deferReply({ flags: MessageFlags.Ephemeral })
        .then(() => inOrder(() => runCommand(interaction)));
    }
    handled?.catch((error) => console.error('Failed to handle game night interaction:', error));
  });
}
