/** Совпадает с диапазоном PUT /api/admin/settings. Пустая строка не означает ноль. */
export function settingLimit(value: string, minimum: 0 | 1 = 0): number | null {
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= minimum && number <= 1_000_000 ? number : null;
}
