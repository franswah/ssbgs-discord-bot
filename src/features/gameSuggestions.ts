import { escapeMarkdown } from 'discord.js';

/**
 * A suggested game. There's no database: each suggestion's message in the
 * thread is its record, so formatting and parsing must stay in sync.
 */
export interface Suggestion {
  game: string; // already escaped for markdown
  note: string; // same
  link: string; // BoardGameGeek page, or empty
  bringing: string[]; // user IDs
  playing: string[]; // user IDs
}

export type Role = 'bringing' | 'playing';

// "🎲 **Root**" or "🎲 **[Root](https://...)**". Brackets typed by users are
// escaped, so only our own links match the second form.
const GAME = /^🎲 \*\*(?:\[(.*)\]\((\S+)\)|(.*))\*\*$/;
const NOTE = /^> (.*)$/;
const BRINGING = /^📦 \*\*Bringing it/;
const PLAYING = /^✋ \*\*Want to play/;

const TOP_PICKS = '\n\n**Top picks so far**\n';
const TOP_PICKS_SHOWN = 5; // keeps the post under Discord's 2000 characters

/** One line, with markdown escaped, so user text can't break the layout. */
export function cleanInput(text: string): string {
  return escapeMarkdown(text.replace(/\s+/g, ' ').trim()).replace(/[[\]]/g, '\\$&');
}

const BGG_GAME =
  /^(?:https?:\/\/)?(?:www\.)?boardgamegeek\.com\/(boardgame(?:expansion)?\/\d+(?:\/[a-z0-9-]+)?)(?:[/?#]\S*)?$/i;

/** Tidies a link to a game on BoardGameGeek. Undefined if it's anything else. */
export function parseBggLink(text: string): string | undefined {
  const path = BGG_GAME.exec(text.trim())?.[1];
  return path && `https://boardgamegeek.com/${path}`;
}

export function formatSuggestion({ game, note, link, bringing, playing }: Suggestion): string {
  const mentions = (ids: string[]) => ids.map((id) => `<@${id}>`).join(', ') || 'nobody yet';
  return [
    // Discord shows a preview of the link, with the box art, under the message.
    `🎲 **${link ? `[${game}](${link})` : game}**`,
    ...(note ? [`> ${note}`] : []),
    `📦 **Bringing it:** ${mentions(bringing)}`,
    `✋ **Want to play (${playing.length}):** ${mentions(playing)}`,
  ].join('\n');
}

export function parseSuggestion(content: string): Suggestion | undefined {
  const [first = '', ...rest] = content.split('\n');
  const title = GAME.exec(first);
  if (!title) return undefined;
  const [, linkedGame, link = '', plainGame = ''] = title;
  const ids = (label: RegExp) =>
    [...(rest.find((line) => label.test(line)) ?? '').matchAll(/<@(\d+)>/g)].map((m) => m[1]!);
  const note = rest.map((line) => NOTE.exec(line)?.[1]).find((text) => text !== undefined);
  return {
    game: linkedGame ?? plainGame,
    note: note ?? '',
    link,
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

/** Adds someone who suggested a game that's already on the list, and their link if it had none. */
export function join(
  suggestion: Suggestion,
  userId: string,
  bringing: boolean,
  link: string,
): Suggestion {
  const add = (ids: string[]) => [...new Set([...ids, userId])];
  return {
    ...suggestion,
    link: suggestion.link || link,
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
  const lines = ranked.slice(0, TOP_PICKS_SHOWN).map(({ game, playing, bringing, url }, index) => {
    const needsCopy = bringing.length === 0 ? ' · needs a copy' : '';
    return `${index + 1}. **${game}** · [${playing.length} want to play](${url})${needsCopy}`;
  });
  const more = ranked.length - lines.length;
  if (more > 0) lines.push(`...and ${more} more in the thread`);
  return intro + TOP_PICKS + lines.join('\n');
}
