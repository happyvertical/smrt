/** Today as the person's own calendar has it, not the UTC date. */
export function localToday(now = new Date()) {
  const part = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())}`;
}
