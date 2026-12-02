import { messageCatalog } from './catalog.js';

const knownKeys = new Set(
  messageCatalog.messages.map((message) => message.key),
);
const candidates = new Map<string, Set<string>>();
for (const message of messageCatalog.messages) {
  if (/\{[^{}]+\}/.test(message.template)) continue;
  const keys = candidates.get(message.template) ?? new Set<string>();
  keys.add(message.key);
  candidates.set(message.template, keys);
}
/** Preserve key identity for stateful messages; map legacy static text only when its owner is unambiguous. */
export function localizeStoredMessage(
  value: string | null | undefined,
  translate: (key: string) => string,
): string {
  if (!value) return '';
  if (knownKeys.has(value)) return translate(value);
  const keys = candidates.get(value);
  return keys?.size === 1 ? translate([...keys][0]) : value;
}
