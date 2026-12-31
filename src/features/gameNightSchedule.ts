// All times are the group's local time (the server runs in UTC).
const TIME_ZONE = 'America/Los_Angeles';
const POST_HOUR = 12; // on the day of the meetup
// If the bot was down at post time it catches up, but not once it's too late.
const LAST_POST_HOUR = 17;

export const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
export type Day = (typeof DAYS)[number];

export interface GameNight {
  day: Day;
  channelId: string;
}

function findDay(text: string): Day | undefined {
  return DAYS.find((day) => day.toLowerCase() === text.toLowerCase());
}

/** Reads the GAME_NIGHTS setting, like "Thursday:123456, Sunday:654321". */
export function parseGameNights(setting: string): GameNight[] {
  const entries = setting.split(',').map((entry) => entry.trim());
  return entries.filter(Boolean).map((entry) => {
    const [, dayText = '', channelId = ''] = /^(\w+)\s*:\s*(\d+)$/.exec(entry) ?? [];
    const day = findDay(dayText);
    if (!day) {
      throw new Error(`GAME_NIGHTS has "${entry}", but expected something like "Thursday:123456"`);
    }
    return { day, channelId };
  });
}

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

/** The next date that falls on this day, which can be today. */
export function nextDate(day: Day, now: Date): string {
  const date = new Date(`${localTime(now).date}T00:00:00Z`); // UTC, so day math ignores DST
  const daysUntil = (DAYS.indexOf(day) - date.getUTCDay() + 7) % 7;
  date.setUTCDate(date.getUTCDate() + daysUntil);
  return date.toISOString().slice(0, 10);
}

/** The date of the meetup that should have a thread right now, if any. */
export function meetupToPost(day: Day, now: Date): string | undefined {
  const { date, hour } = localTime(now);
  const isPostTime = hour >= POST_HOUR && hour < LAST_POST_HOUR;
  return isPostTime && nextDate(day, now) === date ? date : undefined;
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
