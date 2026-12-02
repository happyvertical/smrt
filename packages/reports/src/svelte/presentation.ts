/** Localize only an explicitly supplied presentation hint; legacy labels stay literal. */
export function presentReportCaption(
  field: { label: string; labelKey?: string | null },
  translate: (key: string) => string,
  hasMessage?: (key: string) => boolean,
): string {
  return typeof field.labelKey === 'string' && hasMessage?.(field.labelKey)
    ? translate(field.labelKey)
    : field.label;
}
