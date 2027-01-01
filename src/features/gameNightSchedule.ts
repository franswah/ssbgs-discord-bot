// All times are the group's local time (the server runs in UTC).
const TIME_ZONE = 'America/Los_Angeles';
const DEFAULT_POST_HOUR = 11;
// Six days before. Any earlier would run into the previous week's meetup.
const EARLIEST_POST_HOUR = -6 * 24;
// If the bot was down at post time it catches up, but not once it's too late.
const CATCH_UP_UNTIL_HOUR = 17; // on the day of the meetup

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
  /**
   * 0 to 23 is an hour on the day of the meetup, and a negative number counts back
   * from its midnight (-6 is 6pm the day before, -30 is 6pm two days before).
   */
  postHour: number;
}

function findDay(text: string): Day | undefined {
  return DAYS.find((day) => day.toLowerCase() === text.toLowerCase());
}

/**
 * Reads the GAME_NIGHTS setting, like "Thursday:123456, Sunday:654321:-6". The
 * optional last number is the post hour.
 */
export function parseGameNights(setting: string): GameNight[] {
  const entries = setting.split(',').map((entry) => entry.trim());
  return entries.filter(Boolean).map((entry) => {
    const [, dayText = '', channelId = '', hourText] =
      /^(\w+)\s*:\s*(\d+)(?:\s*:\s*(-?\d+))?$/.exec(entry) ?? [];
    const day = findDay(dayText);
    if (!day) {
      throw new Error(
        `GAME_NIGHTS has "${entry}", but expected something like "Thursday:123456" or "Thursday:123456:-6"`,
      );
    }
    const postHour = hourText === undefined ? DEFAULT_POST_HOUR : Number(hourText);
    if (postHour < EARLIEST_POST_HOUR || postHour > 23) {
      throw new Error(
        `GAME_NIGHTS has "${entry}", but the hour must be from ${EARLIEST_POST_HOUR} to 23`,
      );
    }
    return { day, channelId, postHour };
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
export function meetupToPost(day: Day, postHour: number, now: Date): string | undefined {
  const { date, hour } = localTime(now);
  const meetupDate = nextDate(day, now);
  const daysUntil = (Date.parse(meetupDate) - Date.parse(date)) / 86_400_000;
  const hourOfMeetup = hour - 24 * daysUntil; // negative before the day, like postHour
  // A post hour after the catch-up limit still gets its own hour to post in.
  const endHour = Math.max(CATCH_UP_UNTIL_HOUR, postHour + 1);
  return hourOfMeetup >= postHour && hourOfMeetup < endHour ? meetupDate : undefined;
}

export function gameNightThreadName(meetupDate: string): string {
  const formatted = new Date(`${meetupDate}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  return `Game meetup: ${formatted}`;
}
