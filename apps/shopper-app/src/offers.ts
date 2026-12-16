const DAY_MS = 86_400_000;

// Days left until the offer's last day (Lagos dates), 0 on the last day itself.
export function daysLeft(endsOn: string, now: Date = new Date()): number {
  const end = Date.parse(`${endsOn}T23:59:59+01:00`);
  return Math.max(0, Math.floor((end - now.getTime()) / DAY_MS));
}
