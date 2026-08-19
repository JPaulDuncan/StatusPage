/**
 * Display formatting shared by the public page and the admin console.
 *
 * Timestamps render in UTC with the zone spelled out, everywhere, deliberately.
 * A status page is read during an incident by people in several timezones at
 * once, and "14:03" with no zone is the kind of ambiguity that turns a
 * post-incident review into an argument about when things actually happened.
 */
const FORMATTER = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

export function formatDate(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return `${FORMATTER.format(date)} UTC`;
}
