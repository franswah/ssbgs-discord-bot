import { escapeMarkdown } from 'discord.js';

/**
 * A suggested game. There's no database: each suggestion's message in the
 * thread is its record, so formatting and parsing must stay in sync.
 */
export interface Suggestion {
  game: string; // already escaped for markdown
  note: string; // same
  link: string; // BoardGameGeek page, or empty
  details: string; // player count, length etc. from BoardGameGeek, or empty
  bringing: string[]; // user IDs
  playing: string[]; // user IDs
}

/** The parts that say which game it is, rather than who wants it. */
export type GameInfo = Pick<Suggestion, 'game' | 'link' | 'details'>;

export type Role = 'bringing' | 'playing';

// "🎲 **Root**" or "🎲 **[Root](https://...)**". Brackets typed by users are
// escaped, so only our own links match the second form.
const GAME = /^🎲 \*\*(?:\[(.*)\]\((\S+)\)|(.*))\*\*$/;
const DETAILS = /^-# (.*) · from BoardGameGeek$/; // their terms ask for credit by name
const NOTE = /^> (.*)$/;
const BRINGING = /^📦 \*\*Bringing it/;
const PLAYING = /^✋ \*\*Want to play/;

const TOP_PICKS = '\n\n**Top picks so far**\n';
const TOP_PICKS_SHOWN = 5; // keeps the post under Discord's 2000 characters

/** One line, with markdown escaped, so user text can't break the layout. */
export function cleanInput(text: string): string {
  return escapeMarkdown(text.replace(/\s+/g, ' ').trim()).replace(/[[\]]/g, '\\$&');
}

function bggId(link: string): string | undefined {
  return /\/(\d+)/.exec(link)?.[1];
}

/** Goes by the BoardGameGeek page if both have one, since different games can share a name. */
export function isSameGame(a: GameInfo, b: GameInfo): boolean {
  const [idA, idB] = [bggId(a.link), bggId(b.link)];
  return idA && idB ? idA === idB : a.game.toLowerCase() === b.game.toLowerCase();
}

/** "3/4" if we know the most it plays, from details like "2–4 players", otherwise "3". */
function playerCount({ details, playing }: Suggestion): string {
  const max = /(\d+) players?\b/.exec(details)?.[1];
  return max ? `${playing.length}/${max}` : `${playing.length}`;
}

export function formatSuggestion(suggestion: Suggestion): string {
  const { game, note, link, details, bringing, playing } = suggestion;
  const mentions = (ids: string[]) => ids.map((id) => `<@${id}>`).join(', ') || 'nobody yet';
  return [
    // Discord shows a preview of the link, with the box art, under the message.
    `🎲 **${link ? `[${game}](${link})` : game}**`,
    ...(details ? [`-# ${details} · from BoardGameGeek`] : []),
    ...(note ? [`> ${note}`] : []),
    `📦 **Bringing it:** ${mentions(bringing)}`,
    `✋ **Want to play (${playerCount(suggestion)}):** ${mentions(playing)}`,
  ].join('\n');
}

export function parseSuggestion(content: string): Suggestion | undefined {
  const [first = '', ...rest] = content.split('\n');
  const title = GAME.exec(first);
  if (!title) return undefined;
  const [, linkedGame, link = '', plainGame = ''] = title;
  const ids = (label: RegExp) =>
    [...(rest.find((line) => label.test(line)) ?? '').matchAll(/<@(\d+)>/g)].map((m) => m[1]!);
  const text = (pattern: RegExp) =>
    rest.map((line) => pattern.exec(line)?.[1]).find((match) => match !== undefined) ?? '';
  return {
    game: linkedGame ?? plainGame,
    note: text(NOTE),
    link,
    details: text(DETAILS),
    bringing: ids(BRINGING),
    playing: ids(PLAYING),
  };
}

export function toggle(suggestion: Suggestion, role: Role, userId: string): Suggestion {
  const ids = suggestion[role];
  return {
    ...suggestion,
    [role]: ids.includes(userId) ? ids.filter((id) => id !== userId) : [...ids, userId],
  };
}

/** Adds someone who suggested a game that's already on the list, and any details it was missing. */
export function join(
  suggestion: Suggestion,
  userId: string,
  bringing: boolean,
  { game, link, details }: GameInfo,
): Suggestion {
  const add = (ids: string[]) => [...new Set([...ids, userId])];
  return {
    ...suggestion,
    ...(details || !suggestion.link ? { game, link, details } : {}),
    playing: add(suggestion.playing),
    bringing: bringing ? add(suggestion.bringing) : suggestion.bringing,
  };
}

/** Replaces the ranking at the end of the main post, most wanted games first. */
export function withTopPicks(
  post: string,
  suggestions: (Suggestion & { url: string })[],
): string {
  const intro = post.split(TOP_PICKS)[0] ?? '';
  if (suggestions.length === 0) return intro;
  const ranked = suggestions.toSorted((a, b) => b.playing.length - a.playing.length);
  const lines = ranked.slice(0, TOP_PICKS_SHOWN).map((suggestion, index) => {
    const { game, bringing, url } = suggestion;
    const needsCopy = bringing.length === 0 ? ' · needs a copy' : '';
    return `${index + 1}. **${game}** · [${playerCount(suggestion)} want to play](${url})${needsCopy}`;
  });
  const more = ranked.length - lines.length;
  if (more > 0) lines.push(`...and ${more} more in the thread`);
  return intro + TOP_PICKS + lines.join('\n');
}
