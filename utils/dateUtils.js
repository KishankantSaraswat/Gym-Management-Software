/**
 * Timezone-aware date utilities for AI Gym OS
 * Ensures all weekly day mapping, calendar calculation and date comparisons
 * respect the gym's configured timezone (default: Asia/Kolkata).
 */

import { findGymAttendanceSettings } from '../repositories/gymEntryRepository.js';

export const DEFAULT_GYM_TIMEZONE = 'Asia/Kolkata';

/**
 * Fetch gym configured timezone or fallback to default Asia/Kolkata
 * @param {number|string} gymId
 * @returns {Promise<string>}
 */
export const resolveGymTimezone = async (gymId) => {
  if (!gymId) return DEFAULT_GYM_TIMEZONE;
  try {
    const settings = await findGymAttendanceSettings(gymId);
    return settings?.timezone || DEFAULT_GYM_TIMEZONE;
  } catch (err) {
    return DEFAULT_GYM_TIMEZONE;
  }
};

export const WEEKDAY_MAP = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7
};

export const DAY_NUMBER_MAP = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
  7: 'Sunday'
};

/**
 * Get current calendar date string (YYYY-MM-DD) in a specific timezone
 * @param {Date|string|number} dateInput Optional date input (default: current instant)
 * @param {string} timeZone IANA timezone identifier (default: Asia/Kolkata)
 * @returns {string} Date string in YYYY-MM-DD
 */
export const getLocalCalendarDate = (dateInput = new Date(), timeZone = DEFAULT_GYM_TIMEZONE) => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
};

/**
 * Get the calendar weekday dayNumber (Mon = 1 ... Sun = 7) in the specified timezone
 * @param {Date|string|number} dateInput Optional date input (default: current instant)
 * @param {string} timeZone IANA timezone identifier (default: Asia/Kolkata)
 * @returns {{ dayNumber: number, dayShort: string, dayLong: string, dateStr: string }}
 */
export const getCalendarDayDetails = (dateInput = new Date(), timeZone = DEFAULT_GYM_TIMEZONE) => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);

  const dateStr = getLocalCalendarDate(d, timeZone);

  const dayShort = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short'
  }).format(d);

  const dayLong = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long'
  }).format(d);

  const dayNumber = WEEKDAY_MAP[dayShort] || 1;

  return {
    dayNumber,
    dayShort,
    dayLong,
    dateStr
  };
};

/**
 * Get the full 7-day calendar week (Monday through Sunday) for a given reference date and week offset.
 * @param {Date|string} refDate Reference date
 * @param {number} weekOffset Week offset (0 = current week, -1 = last week, 1 = next week)
 * @param {string} timeZone IANA timezone identifier
 * @returns {{ startDate: string, endDate: string, days: Array<{ dayNumber: number, dayName: string, date: string }> }}
 */
export const getCalendarWeekRange = (refDate = new Date(), weekOffset = 0, timeZone = DEFAULT_GYM_TIMEZONE) => {
  // Obtain calendar details for refDate in gym timezone
  const refDetails = getCalendarDayDetails(refDate, timeZone);
  const [year, month, day] = refDetails.dateStr.split('-').map(Number);

  // Construct UTC noon date object from local calendar date to avoid midnight DST boundary shifts
  const baseDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

  // Monday offset: dayNumber 1 -> 0, dayNumber 7 (Sunday) -> -6
  const daysSinceMonday = refDetails.dayNumber - 1;
  const mondayOffsetDays = (weekOffset * 7) - daysSinceMonday;

  const mondayDate = new Date(baseDate.getTime() + (mondayOffsetDays * 86400000));

  const dayNamesShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const days = [];

  for (let i = 0; i < 7; i++) {
    const curDate = new Date(mondayDate.getTime() + (i * 86400000));
    const dStr = curDate.toISOString().split('T')[0];
    days.push({
      dayNumber: i + 1,
      dayName: dayNamesShort[i],
      date: dStr
    });
  }

  return {
    startDate: days[0].date,
    endDate: days[6].date,
    days
  };
};
