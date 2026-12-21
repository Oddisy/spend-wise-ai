// Record.date is a calendar label stored at noon UTC. Lagos determines "today".
// Never convert a stored label through the browser/server's local time zone.
const zone = 'Africa/Lagos';
const localDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const dayMs = 86_400_000;

export function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftDay(day: string, offset: number): string {
  return dateKey(new Date(Date.parse(day + 'T00:00:00Z') + offset * dayMs));
}

export function analysisPeriod(now = new Date()) {
  const parts = Object.fromEntries(localDate.formatToParts(now).map(p => [p.type, p.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const calendarDays = 30;
  return {
    startInclusive: shiftDay(today, 1 - calendarDays),
    endExclusive: shiftDay(today, 1),
    calendarDays,
    timeZone: zone,
  };
}

export type AnalysisPeriod = ReturnType<typeof analysisPeriod>;

export function dateFilter(period: AnalysisPeriod) {
  return {
    gte: new Date(period.startInclusive + 'T00:00:00Z'),
    lt: new Date(period.endExclusive + 'T00:00:00Z'),
  };
}

export function periodLabel(period: AnalysisPeriod) {
  return `${period.startInclusive} to ${shiftDay(period.endExclusive, -1)} · ${period.calendarDays} days · Lagos`;
}
