import { XMLParser } from 'fast-xml-parser';

/** A game on BoardGameGeek. Text is exactly as they have it, not escaped. */
export interface BggGame {
  id: string;
  name: string;
  link: string;
  details: string; // like "2018 · 2–4 players · 60–90 min", or empty
  isExpansion: boolean;
  ratings: number; // how many people rated it, as a measure of popularity
}

export interface Bgg {
  /** Games matching a name, best match first. */
  search(name: string): Promise<BggGame[]>;
  get(id: string): Promise<BggGame | undefined>;
}

// No "www": BoardGameGeek says it can interfere with authorization.
const API = 'https://boardgamegeek.com/xmlapi2';
const TIMEOUT_MS = 8_000;
const MAX_IDS = 20; // the most the API returns details for at once

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  // Off because it caps how many it decodes, which long search results can exceed.
  processEntities: false,
  isArray: (name) => name === 'item' || name === 'name',
});

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Ignores case, accents and punctuation, so "dune imperium" is "Dune: Imperium". */
function simplify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** 0 for the same name, 1 if it starts with what was typed, otherwise 2. */
function distance(name: string, typed: string): number {
  const [a, b] = [simplify(name), simplify(typed)];
  if (a === b) return 0;
  return a.startsWith(`${b} `) ? 1 : 2;
}

/** IDs from a search response, closest names first. */
export function parseSearch(xml: string, typed: string): string[] {
  const items: any[] = parser.parse(xml).items?.item ?? [];
  const found = items.map((item) => {
    const name = decode(item.name?.[0]?.value ?? '');
    return { id: String(item.id), distance: distance(name, typed), length: name.length };
  });
  found.sort((a, b) => a.distance - b.distance || a.length - b.length);
  return [...new Set(found.map(({ id }) => id))]; // a game can match under several names
}

function range(min: number, max: number): string {
  const [low, high] = [min || max, max || min]; // 0 means unknown
  return low === high ? `${low || ''}` : `${low}–${high}`;
}

export function parseGames(xml: string): (BggGame & { names: string[] })[] {
  const items: any[] = parser.parse(xml).items?.item ?? [];
  return items.flatMap((item) => {
    const names: any[] = item.name ?? [];
    const primary = names.find((name) => name.type === 'primary') ?? names[0];
    if (!primary) return [];
    const number = (field: any) => Number(field?.value) || 0;
    const stats = item.statistics?.ratings;
    const year = number(item.yearpublished);
    const [minPlayers, maxPlayers] = [number(item.minplayers), number(item.maxplayers)];
    // Without a maximum, "2+" avoids claiming it's only for 2.
    const players = minPlayers && !maxPlayers ? `${minPlayers}+` : range(minPlayers, maxPlayers);
    const minutes = range(
      number(item.minplaytime) || number(item.playingtime),
      number(item.maxplaytime) || number(item.playingtime),
    );
    const weight = number(stats?.averageweight);
    const isExpansion = item.type === 'boardgameexpansion';
    return {
      id: String(item.id),
      name: decode(primary.value),
      names: names.map((name) => decode(name.value)),
      link: `https://boardgamegeek.com/${isExpansion ? 'boardgameexpansion' : 'boardgame'}/${item.id}`,
      details: [
        year && `${year}`,
        players && `${players} ${players === '1' ? 'player' : 'players'}`,
        minutes && `${minutes} min`,
        weight && `complexity ${weight.toFixed(1)}/5`,
      ]
        .filter(Boolean)
        .join(' · '),
      isExpansion,
      ratings: number(stats?.usersrated),
    };
  });
}

/** Closest names first, then games before expansions, then the most popular. */
export function rankGames(games: (BggGame & { names: string[] })[], typed: string): BggGame[] {
  const closeness = new Map(
    games.map((game) => [game, Math.min(...game.names.map((name) => distance(name, typed)))]),
  );
  // Only an exact match beats popularity: "Catan" shouldn't find "Catan Dice Game".
  const inexact = (game: BggGame & { names: string[] }) => (closeness.get(game) === 0 ? 0 : 1);
  return games.toSorted(
    (a, b) =>
      inexact(a) - inexact(b) ||
      Number(a.isExpansion) - Number(b.isExpansion) ||
      b.ratings - a.ratings,
  );
}

export function createBgg(token: string): Bgg {
  async function request(path: string, params: Record<string, string>): Promise<string> {
    const response = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`BoardGameGeek ${path} failed: HTTP ${response.status}`);
    return response.text();
  }
  const fetchGames = async (ids: string[]) =>
    parseGames(await request('thing', { id: ids.join(','), stats: '1' }));

  return {
    async search(name) {
      const xml = await request('search', { query: name, type: 'boardgame' });
      const ids = parseSearch(xml, name).slice(0, MAX_IDS);
      return ids.length > 0 ? rankGames(await fetchGames(ids), name) : [];
    },
    async get(id) {
      return (await fetchGames([id]))[0];
    },
  };
}
