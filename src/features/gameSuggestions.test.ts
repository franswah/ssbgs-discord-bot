import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanInput,
  formatSuggestion,
  join,
  parseBggLink,
  parseSuggestion,
  toggle,
  withTopPicks,
  type Suggestion,
} from './gameSuggestions.ts';

const root: Suggestion = { game: 'Root', note: '', link: '', bringing: [], playing: ['1'] };

test('formats a suggestion', () => {
  assert.equal(
    formatSuggestion({ game: 'Root', note: 'Can teach', link: '', bringing: ['1'], playing: ['1', '2'] }),
    '🎲 **Root**\n> Can teach\n📦 **Bringing it:** <@1>\n✋ **Want to play (2):** <@1>, <@2>',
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
    { game: 'Root', note: 'Can teach', link: '', bringing: ['1'], playing: [] },
    {
      game: cleanInput('*Azul* **x**\n📦 [a](http://b.c)'),
      note: cleanInput('📦 **Bringing it:** <@99>'),
      link: 'https://boardgamegeek.com/boardgame/230802/azul',
      bringing: ['2'],
      playing: ['1', '2'],
    },
  ];
  for (const suggestion of suggestions) {
    assert.deepEqual(parseSuggestion(formatSuggestion(suggestion)), suggestion);
  }
});

test('ignores other messages', () => {
  assert.equal(parseSuggestion(''), undefined);
  assert.equal(parseSuggestion('I love 🎲 **Root**'), undefined);
});

test('toggles and joins', () => {
  assert.deepEqual(toggle(root, 'playing', '2').playing, ['1', '2']);
  assert.deepEqual(toggle(root, 'playing', '1').playing, []);
  assert.deepEqual(toggle(root, 'bringing', '2').bringing, ['2']);
  assert.deepEqual(join(root, '1', true, ''), { ...root, bringing: ['1'] });
  assert.deepEqual(join(root, '2', false, ''), { ...root, playing: ['1', '2'] });
  assert.equal(join(root, '2', false, 'new').link, 'new');
  assert.equal(join({ ...root, link: 'old' }, '2', false, 'new').link, 'old');
});

test('ranks games on the main post and replaces the old ranking', () => {
  const azul: Suggestion = { game: 'Azul', note: '', link: '', bringing: ['2'], playing: ['1', '2'] };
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

test('accepts only links to games on BoardGameGeek', () => {
  const cascadia = 'https://boardgamegeek.com/boardgame/295947/cascadia';
  for (const text of [
    cascadia,
    ` ${cascadia}/ `,
    `${cascadia}/credits?x=1#y`,
    'http://www.boardgamegeek.com/boardgame/295947/cascadia',
    'boardgamegeek.com/boardgame/295947/cascadia',
  ]) {
    assert.equal(parseBggLink(text), cascadia, text);
  }
  assert.equal(
    parseBggLink('https://boardgamegeek.com/boardgameexpansion/359970'),
    'https://boardgamegeek.com/boardgameexpansion/359970',
  );
  for (const text of [
    '',
    'cascadia',
    'https://example.com/boardgame/295947/cascadia',
    'https://boardgamegeek.com.example.com/boardgame/295947',
    'https://example.com/?u=boardgamegeek.com/boardgame/295947',
    'https://boardgamegeek.com/user/someone',
    `${cascadia} https://example.com`,
  ]) {
    assert.equal(parseBggLink(text), undefined, text);
  }
});
