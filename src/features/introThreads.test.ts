import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MessageType } from 'discord.js';
import { isIntro, parseName, threadName } from './introThreads.ts';

const intro = { channelId: 'intro', type: MessageType.Default, author: { bot: false } };

test('accepts a normal message in the intro channel', () => {
  assert.equal(isIntro(intro, 'intro'), true);
});

test('ignores other channels, bots, replies, and system messages', () => {
  assert.equal(isIntro({ ...intro, channelId: 'general' }, 'intro'), false);
  assert.equal(isIntro({ ...intro, author: { bot: true } }, 'intro'), false);
  assert.equal(isIntro({ ...intro, type: MessageType.Reply }, 'intro'), false);
  assert.equal(isIntro({ ...intro, type: MessageType.UserJoin }, 'intro'), false);
});

test('finds the name and drops formatting and pronouns', () => {
  const cases = {
    'Name: Connor (he/him)': 'Connor',
    '**Name:** Connor (he/him)': 'Connor',
    '**Name**: Connor': 'Connor',
    '**Name: Connor (he/him)**': 'Connor',
    '__**Name:**__ **Connor** (he/him)': 'Connor',
    'Hi all!\r\n- name: Mary-Jane O\'Neil [she/her]\r\nGames: Root': "Mary-Jane O'Neil",
    'Name: Connor he/him': 'Connor',
    'Name: Connor - they/them': 'Connor',
    'Name (pronouns): Connor (he/him)': 'Connor',
    'Name: Theo': 'Theo',
  };
  for (const [content, expected] of Object.entries(cases)) {
    assert.equal(parseName(content), expected, content);
  }
});

test('finds no name when the line is missing or empty', () => {
  for (const content of ['', 'Hi, I am Connor', 'Username: con', 'Name:\nGames: Root', 'Name: (he/him)', '**Name:** he/him']) {
    assert.equal(parseName(content), undefined, content);
  }
});

test('names the thread after the poster, within the length limit', () => {
  assert.equal(threadName('Sam'), 'Welcome, Sam!');
  assert.equal(threadName('x'.repeat(200)).length, 100);
});
