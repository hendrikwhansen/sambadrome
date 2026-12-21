/** Formats a time as YYYY-MM-DD HH:MM:SS in the time zone of the process (TZ), or UTC when TZ is not set. */
export function localTime(date: Date): string {
  const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
  const day = `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
