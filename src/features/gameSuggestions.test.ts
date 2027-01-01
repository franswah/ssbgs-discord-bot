import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanInput,
  formatSuggestion,
  isSameGame,
  join,
  parseSuggestion,
  toggle,
  withTopPicks,
  type Suggestion,
} from './gameSuggestions.ts';

const root: Suggestion = { game: 'Root', note: '', link: '', details: '', bringing: [], playing: ['1'] };

test('formats a suggestion', () => {
  assert.equal(
    formatSuggestion({ game: 'Root', note: 'Can teach', link: '', details: '2–4 players', bringing: ['1'], playing: ['1', '2'] }),
    '🎲 **Root**\n-# 2–4 players\n> Can teach\n📦 **Bringing it:** <@1>\n✋ **Want to play (2/4):** <@1>, <@2>',
  );
});

test('links the title when there is a link', () => {
  const link = 'https://boardgamegeek.com/boardgame/237182/root';
  assert.equal(formatSuggestion({ ...root, link }).split('\n')[0], `🎲 **[Root](${link})**`);
});

test('reads back exactly what it wrote', () => {
  const suggestions: Suggestion[] = [
    root,
    { ...root, game: cleanInput('[Root](https://example.com)') },
    { ...root, game: cleanInput('Root] [2nd ed.] (x)'), link: 'https://boardgamegeek.com/boardgame/1' },
    { game: 'Root', note: 'Can teach', link: '', details: '', bringing: ['1'], playing: [] },
    {
      game: cleanInput('*Azul* **x**\n📦 [a](http://b.c)'),
      note: cleanInput('📦 **Bringing it:** <@99>'),
      link: 'https://boardgamegeek.com/boardgame/230802/azul',
      details: '2017 · 2–4 players · 30–45 min · complexity 1.8/5',
      bringing: ['2'],
      playing: ['1', '2'],
    },
  ];
  for (const suggestion of suggestions) {
    assert.deepEqual(parseSuggestion(formatSuggestion(suggestion)), suggestion);
  }
});

test('reads details from older messages that credited BoardGameGeek', () => {
  const old = '🎲 **Root**\n-# 2018 · 2–4 players · from BoardGameGeek\n✋ **Want to play (1/4):** <@1>';
  assert.equal(parseSuggestion(old)?.details, '2018 · 2–4 players');
});

test('ignores other messages', () => {
  assert.equal(parseSuggestion(''), undefined);
  assert.equal(parseSuggestion('I love 🎲 **Root**'), undefined);
});

test('toggles and joins', () => {
  assert.deepEqual(toggle(root, 'playing', '2').playing, ['1', '2']);
  assert.deepEqual(toggle(root, 'playing', '1').playing, []);
  assert.deepEqual(toggle(root, 'bringing', '2').bringing, ['2']);
  assert.deepEqual(join(root, '1', true, root), { ...root, bringing: ['1'] });
  assert.deepEqual(join(root, '2', false, root), { ...root, playing: ['1', '2'] });
});

test('fills in missing details when joining, without losing any', () => {
  const plain = { game: 'Root', link: '', details: '' };
  const linked = { game: 'Root', link: 'https://boardgamegeek.com/boardgame/1', details: '' };
  const full = { ...linked, details: '2–4 players' };
  assert.deepEqual(join(root, '1', false, linked), { ...root, ...linked });
  assert.deepEqual(join({ ...root, ...linked }, '1', false, full), { ...root, ...full });
  assert.deepEqual(join({ ...root, ...full }, '1', false, plain), { ...root, ...full });
  assert.deepEqual(join({ ...root, ...full }, '1', false, linked), { ...root, ...full });
});

test('recognizes the same game', () => {
  const game = (name: string, link = '') => ({ game: name, link, details: '' });
  const one = 'https://boardgamegeek.com/boardgame/1';
  assert.ok(isSameGame(game('Root'), game('root')));
  assert.ok(isSameGame(game('Root', one), game('root')));
  assert.ok(isSameGame(game('Root', one), game('Root 2nd ed', `${one}/root`)));
  assert.ok(!isSameGame(game('Dune', one), game('Dune', 'https://boardgamegeek.com/boardgame/2')));
  assert.ok(!isSameGame(game('Root'), game('Azul')));
});

test('shows how many can play only when it is known', () => {
  const count = (details: string) =>
    /\((.*)\):\*\* <@1>$/.exec(formatSuggestion({ ...root, details }))?.[1];
  assert.equal(count('2018 · 2–4 players · 60–90 min'), '1/4');
  assert.equal(count('1 player'), '1/1');
  assert.equal(count('2018 · 2+ players'), '1');
  assert.equal(count(''), '1');
  const picks = withTopPicks('Intro', [{ ...root, details: '2–4 players', url: 'https://r' }]);
  assert.match(picks, /\[1\/4 want to play\]/);
});

test('ranks games on the main post and replaces the old ranking', () => {
  const azul: Suggestion = { game: 'Azul', note: '', link: '', details: '', bringing: ['2'], playing: ['1', '2'] };
  const first = withTopPicks('Intro', [{ ...root, url: 'https://r' }]);
  assert.equal(
    first,
    'Intro\n\n**Top picks so far**\n1. **Root** · [1 want to play](https://r) · needs a copy',
  );
  assert.equal(
    withTopPicks(first, [{ ...root, url: 'https://r' }, { ...azul, url: 'https://a' }]),
    'Intro\n\n**Top picks so far**\n1. **Azul** · [2 want to play](https://a)\n' +
      '2. **Root** · [1 want to play](https://r) · needs a copy',
  );
  assert.equal(withTopPicks(first, []), 'Intro');
});

test('keeps the main post within the length limit', () => {
  const url = `https://discord.com/channels/${'1'.repeat(20)}/${'1'.repeat(20)}/${'1'.repeat(20)}`;
  const long = { ...root, game: cleanInput('*'.repeat(80)), url };
  assert.ok(withTopPicks('x'.repeat(400), Array(20).fill(long)).length <= 2000);
});
