import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBgg, parseGames, parseSearch, rankGames } from './bgg.ts';

const item = (id: number, name: string, { type = 'boardgame', ratings = 0, extra = '' } = {}) =>
  `<item type="${type}" id="${id}"><name type="primary" sortindex="1" value="${name}" />${extra}
  <statistics page="1"><ratings><usersrated value="${ratings}" /><averageweight value="0" /></ratings></statistics></item>`;
const items = (...all: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?><items termsofuse="x">${all.join('')}</items>`;

test('puts the closest names first in a search', () => {
  const xml = items(
    item(1, 'The Root of Evil'),
    item(2, 'Root: The Riverfolk Expansion'),
    item(3, 'Root'),
    item(3, 'ROOT'),
  );
  assert.deepEqual(parseSearch(xml, 'root'), ['3', '2', '1']);
  assert.deepEqual(parseSearch(items(item(4, 'X'), item(5, 'Dune: Imperium')), 'dune imperium'), ['5', '4']);
  assert.deepEqual(parseSearch('<items total="0" termsofuse="x"></items>', 'root'), []);
  assert.deepEqual(parseSearch('<items total="0" termsofuse="x"/>', 'root'), []);
});

test('reads the details of a game', () => {
  const [game] = parseGames(`<?xml version="1.0" encoding="utf-8"?>
<items termsofuse="x"><item type="boardgame" id="237182">
  <thumbnail>https://example.com/a.jpg</thumbnail>
  <name type="alternate" sortindex="1" value="Root (alt)" />
  <name type="primary" sortindex="1" value="Root &amp; Bob&#039;s" />
  <yearpublished value="2018" /><minplayers value="2" /><maxplayers value="4" />
  <poll name="suggested_numplayers"><results numplayers="1"><result value="Best" numvotes="1" /></results></poll>
  <playingtime value="90" /><minplaytime value="60" /><maxplaytime value="90" />
  <statistics page="1"><ratings><usersrated value="5000" /><averageweight value="3.81" /></ratings></statistics>
</item></items>`);
  assert.deepEqual(game, {
    id: '237182',
    name: "Root & Bob's",
    names: ['Root (alt)', "Root & Bob's"],
    link: 'https://boardgamegeek.com/boardgame/237182',
    details: '2018 · 2–4 players · 60–90 min · complexity 3.8/5',
    isExpansion: false,
    ratings: 5000,
  });
});

test('leaves out details it does not know', () => {
  const extra = '<yearpublished value="0" /><minplayers value="2" /><maxplayers value="0" />';
  assert.equal(parseGames(items(item(1, 'A', { extra })))[0]?.details, '2+ players');
  assert.equal(parseGames(items(item(1, 'A')))[0]?.details, '');
  assert.deepEqual(parseGames('<items termsofuse="x"></items>'), []);
});

test('ranks exact names, then games over expansions, then popularity', () => {
  const games = parseGames(
    items(
      item(1, 'Catan Dice Game', { ratings: 9 }),
      item(2, 'Catan: Seafarers', { type: 'boardgameexpansion', ratings: 99 }),
      item(3, 'CATAN', { ratings: 1 }),
      item(4, 'Rivals for Catan', { ratings: 50 }),
    ),
  );
  assert.deepEqual(rankGames(games, 'catan').map(({ id }) => id), ['3', '4', '1', '2']);
});

test('decodes long search results', () => {
  const many = Array.from({ length: 3000 }, (_, i) => item(i, 'Bob&#039;s &amp; game'));
  assert.equal(parseSearch(items(...many), 'x').length, 3000);
});

test('sends the token, and looks up what the search found', async (t) => {
  const requests: [string, string | null][] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push([url, new Headers(init.headers).get('authorization')]);
    return new Response(items(item(1, 'Root & Co'.replace('&', '&amp;')), item(2, 'Root')));
  });
  const [best] = await createBgg('secret').search('root');
  assert.equal(best?.id, '2');
  assert.deepEqual(requests, [
    ['https://boardgamegeek.com/xmlapi2/search?query=root&type=boardgame', 'Bearer secret'],
    ['https://boardgamegeek.com/xmlapi2/thing?id=2%2C1&stats=1', 'Bearer secret'],
  ]);
});

test('fails on an error response', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('Unauthorized', { status: 401 }));
  await assert.rejects(createBgg('bad').get('1'), /HTTP 401/);
});
