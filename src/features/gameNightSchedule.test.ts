import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  gameNightThreadName,
  localTime,
  meetupToPost,
  nextDate,
  parseGameNights,
} from './gameNightSchedule.ts';

test('converts to local time, including at midnight', () => {
  assert.deepEqual(localTime(new Date('2027-01-07T08:00:00Z')), { date: '2027-01-07', hour: 0 });
  assert.deepEqual(localTime(new Date('2027-01-07T07:59:00Z')), { date: '2027-01-06', hour: 23 });
});

test('posts on the day from the post hour to 5pm, Pacific', () => {
  const cases: [string, string | undefined][] = [
    ['2027-01-06T12:00:00-08:00', undefined], // Wednesday
    ['2027-01-07T10:59:00-08:00', undefined], // Thursday
    ['2027-01-07T11:00:00-08:00', '2027-01-07'],
    ['2027-01-07T16:59:00-08:00', '2027-01-07'],
    ['2027-01-07T17:00:00-08:00', undefined],
    ['2027-01-08T12:00:00-08:00', undefined], // Friday
    ['2027-07-08T10:59:00-07:00', undefined], // Thursday, daylight time
    ['2027-07-08T11:00:00-07:00', '2027-07-08'],
  ];
  for (const [now, expected] of cases) {
    assert.equal(meetupToPost('Thursday', 11, new Date(now)), expected, now);
  }
});

test('a negative post hour counts back from midnight of the meetup day', () => {
  const cases: [string, string | undefined][] = [
    ['2027-01-06T17:59:00-08:00', undefined], // Wednesday
    ['2027-01-06T18:00:00-08:00', '2027-01-07'],
    ['2027-01-07T00:00:00-08:00', '2027-01-07'], // still catching up
    ['2027-01-07T16:59:00-08:00', '2027-01-07'],
    ['2027-01-07T17:00:00-08:00', undefined],
  ];
  for (const [now, expected] of cases) {
    assert.equal(meetupToPost('Thursday', -6, new Date(now)), expected, now);
  }
  const beforeClocksChange = new Date('2027-03-13T18:00:00-08:00'); // Saturday
  assert.equal(meetupToPost('Sunday', -6, beforeClocksChange), '2027-03-14');
});

test('can post more than a day before the meetup', () => {
  const post = (postHour: number, now: string) => meetupToPost('Thursday', postHour, new Date(now));
  assert.equal(post(-30, '2027-01-05T17:59:00-08:00'), undefined); // Tuesday
  assert.equal(post(-30, '2027-01-05T18:00:00-08:00'), '2027-01-07');
  // The earliest setting: this week's until Thursday 5pm, then next week's from Friday.
  assert.equal(post(-144, '2027-01-07T16:59:00-08:00'), '2027-01-07');
  assert.equal(post(-144, '2027-01-07T23:59:00-08:00'), undefined);
  assert.equal(post(-144, '2027-01-08T00:00:00-08:00'), '2027-01-14');
});

test('a post hour after 5pm still posts', () => {
  const post = (now: string) => meetupToPost('Thursday', 18, new Date(now));
  assert.equal(post('2027-01-07T17:59:00-08:00'), undefined);
  assert.equal(post('2027-01-07T18:00:00-08:00'), '2027-01-07');
  assert.equal(post('2027-01-07T19:00:00-08:00'), undefined);
});

test('finds the next date for a day, counting today', () => {
  const thursday = new Date('2026-12-31T20:00:00-08:00'); // already Friday in UTC
  assert.equal(nextDate('Thursday', thursday), '2026-12-31');
  assert.equal(nextDate('Friday', thursday), '2027-01-01');
  assert.equal(nextDate('Wednesday', thursday), '2027-01-06');
});

test('reads the GAME_NIGHTS setting', () => {
  assert.deepEqual(parseGameNights('Thursday:123, sunday : 456 : -6,Friday:789:0'), [
    { day: 'Thursday', channelId: '123', postHour: 11 },
    { day: 'Sunday', channelId: '456', postHour: -6 },
    { day: 'Friday', channelId: '789', postHour: 0 },
  ]);
  assert.deepEqual(parseGameNights(''), []);
  assert.equal(parseGameNights('Thursday:123:-144')[0]?.postHour, -144);
  assert.equal(parseGameNights('Thursday:123:23')[0]?.postHour, 23);
  const allBad = [
    '123',
    'Thursday',
    'Thursday:',
    'Thurs:123',
    'Thursday:abc',
    'Thursday:1 Sunday:2',
    'Thursday:123:',
    'Thursday:123:11am',
    'Thursday:123:24',
    'Thursday:123:-145',
  ];
  for (const bad of allBad) {
    assert.throws(() => parseGameNights(bad), /GAME_NIGHTS/, bad);
  }
});

test('names the thread after the meetup date', () => {
  assert.equal(gameNightThreadName('2027-01-07'), 'Game meetup: Thursday, January 7');
});
