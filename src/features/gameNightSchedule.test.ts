import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  gameNightHeading,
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

test('posts on the day from 12pm to 5pm, Pacific', () => {
  const cases: [string, string | undefined][] = [
    ['2027-01-06T12:00:00-08:00', undefined], // Wednesday
    ['2027-01-07T11:59:00-08:00', undefined], // Thursday
    ['2027-01-07T12:00:00-08:00', '2027-01-07'],
    ['2027-01-07T16:59:00-08:00', '2027-01-07'],
    ['2027-01-07T17:00:00-08:00', undefined],
    ['2027-01-08T12:00:00-08:00', undefined], // Friday
    ['2027-07-08T11:59:00-07:00', undefined], // Thursday, daylight time
    ['2027-07-08T12:00:00-07:00', '2027-07-08'],
  ];
  for (const [now, expected] of cases) {
    assert.equal(meetupToPost('Thursday', new Date(now)), expected, now);
  }
});

test('finds the next date for a day, counting today', () => {
  const thursday = new Date('2026-12-31T20:00:00-08:00'); // already Friday in UTC
  assert.equal(nextDate('Thursday', thursday), '2026-12-31');
  assert.equal(nextDate('Friday', thursday), '2027-01-01');
  assert.equal(nextDate('Wednesday', thursday), '2027-01-06');
});

test('reads the GAME_NIGHTS setting', () => {
  assert.deepEqual(parseGameNights('Thursday:123, sunday : 456,'), [
    { day: 'Thursday', channelId: '123' },
    { day: 'Sunday', channelId: '456' },
  ]);
  assert.deepEqual(parseGameNights(''), []);
  for (const bad of ['123', 'Thursday', 'Thursday:', 'Thurs:123', 'Thursday:abc', 'Thursday:1 Sunday:2']) {
    assert.throws(() => parseGameNights(bad), /GAME_NIGHTS/, bad);
  }
});

test('names the thread after the meetup date', () => {
  assert.equal(gameNightThreadName('2027-01-07'), 'Game night: Thursday, January 7');
});

test('says "tonight" on the day of the meetup', () => {
  const heading = (now: string) => gameNightHeading('2027-01-07', new Date(now));
  assert.equal(heading('2027-01-07T12:00:00-08:00'), 'Game night tonight!');
  assert.equal(heading('2027-01-06T12:00:00-08:00'), 'Game night: Thursday, January 7');
});
