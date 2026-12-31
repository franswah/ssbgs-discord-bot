import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Events,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type AnyThreadChannel,
  type ButtonInteraction,
  type Client,
  type Message,
  type ModalSubmitInteraction,
  type TextChannel,
} from 'discord.js';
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

// The weekly schedule, in the group's local time (the server runs in UTC).
const TIME_ZONE = 'America/Los_Angeles';
const MEETUP_DAY = 4; // Thursday (0 = Sunday)
const POST_DAYS_BEFORE = 0; // the same day
const POST_HOUR = 12;
// If the bot was down at post time it catches up, but not once it's too late.
const LAST_POST_HOUR = 17; // on the day of the meetup

const CHECK_INTERVAL_MS = 5 * 60_000;
const SUGGEST_ID = 'game-night-suggest'; // followed by ":<meetup date>"
const TOGGLE_ID = 'game-night-toggle'; // followed by ":playing" or ":bringing"

/** The date ("2027-01-07") and hour (0-23) in the group's time zone. */
export function localTime(now: Date): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** The date of the meetup that should have a thread right now, if any. */
export function meetupToPost(now: Date): string | undefined {
  const { date, hour } = localTime(now);
  const day = new Date(`${date}T00:00:00Z`); // UTC, so day math ignores DST
  const daysUntil = (MEETUP_DAY - day.getUTCDay() + 7) % 7;
  if (daysUntil > POST_DAYS_BEFORE) return undefined;
  if (daysUntil === POST_DAYS_BEFORE && hour < POST_HOUR) return undefined;
  if (daysUntil === 0 && hour >= LAST_POST_HOUR) return undefined;
  day.setUTCDate(day.getUTCDate() + daysUntil);
  return day.toISOString().slice(0, 10);
}

export function gameNightThreadName(meetupDate: string): string {
  const formatted = new Date(`${meetupDate}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  return `Game night: ${formatted}`;
}

/** The main post's heading. The thread keeps the date, which tells weeks apart. */
export function gameNightHeading(meetupDate: string, now: Date): string {
  return meetupDate === localTime(now).date
    ? 'Game night tonight!'
    : gameNightThreadName(meetupDate);
}

/** Fetches the channel, failing with a clear message if it isn't set up right. */
async function fetchGameNightChannel(
  client: Client<true>,
  channelId: string,
): Promise<TextChannel> {
  const channel = await client.channels.fetch(channelId);
  if (channel?.type !== ChannelType.GuildText) {
    throw new Error(`GAME_NIGHT_CHANNEL_ID ${channelId} is not a server text channel`);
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
async function threadExists(channel: TextChannel, name: string): Promise<boolean> {
  const isMatch = (thread: { name: string; ownerId: string | null }) =>
    thread.name === name && thread.ownerId === channel.client.user.id;
  const active = await channel.threads.fetchActive();
  if (active.threads.some(isMatch)) return true;
  const archived = await channel.threads.fetchArchived({ limit: 100 });
  return archived.threads.some(isMatch);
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
  console.log(`Posted "${name}"`);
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
    allowedMentions: { parse: [] }, // show names without pinging anyone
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

// Changes read a message and then edit it, so they run one at a time. Otherwise
// two people clicking together could overwrite each other.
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
      const message = await thread.send(
        suggestionMessage({
          game,
          note,
          link,
          bringing: bringing ? [userId] : [],
          playing: [userId],
        }),
      );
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

export function registerGameNight(client: Client, channelId: string): void {
  let lastPosted: string | undefined;
  let checking = false;

  async function check(readyClient: Client<true>): Promise<void> {
    const meetupDate = meetupToPost(new Date());
    if (!meetupDate || meetupDate === lastPosted || checking) return;
    checking = true;
    try {
      const channel = await fetchGameNightChannel(readyClient, channelId);
      if (!(await threadExists(channel, gameNightThreadName(meetupDate)))) {
        await postGameNight(channel, meetupDate);
      }
      lastPosted = meetupDate;
    } finally {
      checking = false;
    }
  }

  client.once(Events.ClientReady, async (readyClient) => {
    const runCheck = () =>
      check(readyClient).catch((error) => console.error('Failed to post game night:', error));
    try {
      // Log setup mistakes at startup instead of when the first post is due.
      const channel = await fetchGameNightChannel(readyClient, channelId);
      console.log(`Posting game nights in #${channel.name}`);
    } catch (error) {
      console.error('Game night setup problem:', error);
    }
    setInterval(runCheck, CHECK_INTERVAL_MS);
    await runCheck();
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
    }
    handled?.catch((error) => console.error('Failed to handle game suggestion:', error));
  });
}
