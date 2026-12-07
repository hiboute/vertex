/**
 * kit/schedule.js: the timing rules of an automation and the next run
 * they give, as wall-clock times in an IANA time zone.
 *
 * A rule is one of:
 *   { kind: 'hourly',   minute }                      every hour at :minute
 *   { kind: 'daily',    time }                        every day at time
 *   { kind: 'weekdays', time }                        Monday to Friday at time
 *   { kind: 'weekly',   time, weekdays: [1..7] }      ISO weekdays, Monday = 1
 *   { kind: 'monthly',  time, day: 1..31 }            the last day when shorter
 *   { kind: 'once',     date: 'YYYY-MM-DD', time }    one run, then the task ends
 * each with `timeZone`. `time` is 'HH:MM' (24 h).
 *
 * A local time that does not exist (the clocks go forward over it) runs later
 * by the length of the jump, not at the first minute after it: 02:30 runs at
 * 03:30 on the night the clocks go from 02:00 to 03:00, and 02:15 at 02:45
 * where the jump is half an hour. It is the instant that time would have been
 * on the clock of before the change. A time that happens twice (the clocks go
 * back) runs once, at the earlier instant. No dependency: the zone offsets
 * come from Intl.
 */

export const KINDS = ['hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'once'];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** A rule mistake, answered as 400. */
export class RuleError extends Error {}

/** True when `zone` is an IANA zone (or UTC) this runtime knows. */
export function validZone(zone) {
	if (typeof zone !== 'string' || zone === '') return false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

/**
 * Check and normalise a rule from the browser.
 * @param input - the raw rule.
 * @returns the rule with only its own fields.
 * @throws RuleError when a field is missing or out of range.
 */
export function checkRule(input) {
	if (input === null || typeof input !== 'object') throw new RuleError('schedule must be an object.');
	const kind = input.kind;
	if (!KINDS.includes(kind)) throw new RuleError(`schedule.kind must be one of ${KINDS.join(', ')}.`);
	const timeZone = input.timeZone ?? 'UTC';
	if (!validZone(timeZone)) throw new RuleError('schedule.timeZone must be an IANA time zone.');
	if (kind === 'hourly') {
		const minute = input.minute ?? 0;
		if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new RuleError('schedule.minute must be 0 to 59.');
		return { kind, minute, timeZone };
	}
	if (typeof input.time !== 'string' || !TIME.test(input.time)) throw new RuleError('schedule.time must be HH:MM.');
	const rule = { kind, time: input.time, timeZone };
	if (kind === 'weekly') {
		const days = Array.isArray(input.weekdays) ? input.weekdays : [];
		if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw new RuleError('schedule.weekdays must list ISO weekdays 1 (Monday) to 7 (Sunday).');
		rule.weekdays = [...new Set(days)].sort((a, b) => a - b);
	}
	if (kind === 'monthly') {
		const day = input.day ?? 1;
		if (!Number.isInteger(day) || day < 1 || day > 31) throw new RuleError('schedule.day must be 1 to 31.');
		rule.day = day;
	}
	if (kind === 'once') {
		const m = typeof input.date === 'string' ? DATE.exec(input.date) : null;
		if (m === null) throw new RuleError('schedule.date must be YYYY-MM-DD.');
		rule.date = input.date;
	}
	return rule;
}

/** The wall-clock fields of `ms` in `zone`. */
export function partsIn(ms, zone) {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
	}).formatToParts(new Date(ms));
	const get = (type) => parts.find((p) => p.type === type)?.value;
	const weekday = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[get('weekday')];
	return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')), hour: Number(get('hour')), minute: Number(get('minute')), second: Number(get('second')), weekday };
}

/** The zone's offset from UTC at `ms`, in milliseconds. */
function offsetAt(ms, zone) {
	const p = partsIn(ms, zone);
	return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * The UTC instant of a local wall-clock time in `zone`: the earlier one when
 * it happens twice. When it does not exist, the instant it would have been on
 * the clock of before the change, so it reads later by the length of the jump
 * (02:30 gives 03:30 for a jump of one hour).
 */
export function zonedToUtc(year, month, day, hour, minute, zone) {
	const naive = Date.UTC(year, month - 1, day, hour, minute);
	const candidates = new Set([naive - offsetAt(naive - DAY_MS / 2, zone), naive - offsetAt(naive + DAY_MS / 2, zone), naive - offsetAt(naive, zone)]);
	const matches = [...candidates].filter((ms) => {
		const p = partsIn(ms, zone);
		return p.year === year && p.month === month && p.day === day && p.hour === hour && p.minute === minute;
	}).sort((a, b) => a - b);
	if (matches.length > 0) return matches[0];
	// A gap: the clock jumps over this time. The offset of before the jump is
	// the smallest of the candidates' (clocks go forward, so it grows), and
	// with it the time lands after the gap, shifted by the length of the jump.
	return naive - Math.min(...[...candidates].map((ms) => naive - ms));
}

function daysInMonth(year, month) {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function hm(time) {
	const [h, m] = time.split(':').map(Number);
	return { h, m };
}

/**
 * The first run of `rule` strictly after `afterMs`, or null when there is none
 * (a one-time rule already past).
 */
export function nextRun(rule, afterMs) {
	const zone = rule.timeZone;
	if (rule.kind === 'hourly') {
		const start = Math.floor(afterMs / 60_000) * 60_000;
		for (let i = 1; i <= 61; i++) {
			const ms = start + i * 60_000;
			if (partsIn(ms, zone).minute === rule.minute && ms > afterMs) return ms;
		}
		return null;
	}
	const { h, m } = hm(rule.time);
	if (rule.kind === 'once') {
		const [y, mo, d] = rule.date.split('-').map(Number);
		const ms = zonedToUtc(y, mo, d, h, m, zone);
		return ms > afterMs ? ms : null;
	}
	const today = partsIn(afterMs, zone);
	let cursor = Date.UTC(today.year, today.month - 1, today.day);
	for (let i = 0; i < 400; i++, cursor += DAY_MS) {
		const date = new Date(cursor);
		const y = date.getUTCFullYear();
		const mo = date.getUTCMonth() + 1;
		const d = date.getUTCDate();
		const weekday = ((date.getUTCDay() + 6) % 7) + 1;
		if (rule.kind === 'weekdays' && weekday > 5) continue;
		if (rule.kind === 'weekly' && !rule.weekdays.includes(weekday)) continue;
		if (rule.kind === 'monthly' && d !== Math.min(rule.day, daysInMonth(y, mo))) continue;
		const ms = zonedToUtc(y, mo, d, h, m, zone);
		if (ms > afterMs) return ms;
	}
	return null;
}

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function ordinal(n) {
	const s = ['th', 'st', 'nd', 'rd'];
	const v = n % 100;
	return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** A short English label, like "Daily at 09:00" (the Client has its own). */
export function describe(rule) {
	switch (rule.kind) {
		case 'hourly': return `Hourly at :${String(rule.minute).padStart(2, '0')}`;
		case 'daily': return `Daily at ${rule.time}`;
		case 'weekdays': return `Weekdays at ${rule.time}`;
		case 'weekly': return `Every ${rule.weekdays.map((d) => WEEKDAY_NAMES[d - 1]).join(', ')} at ${rule.time}`;
		case 'monthly': return `Monthly on the ${ordinal(rule.day)} at ${rule.time}`;
		case 'once': return `Once on ${rule.date} at ${rule.time}`;
		default: return '';
	}
}
