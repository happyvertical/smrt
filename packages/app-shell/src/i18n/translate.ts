import { messageCatalog } from './catalog.generated.js';
export type InterfaceTranslator = (
  key: string,
  variables?: Record<string, unknown>,
) => string;
const defaults = new Map(
  messageCatalog.messages.map(({ key, template }) => [key, template]),
);
export const englishTranslate: InterfaceTranslator = (key, variables = {}) =>
  (defaults.get(key) ?? key).replace(/\{([A-Za-z_][\w]*)\}/g, (token, name) =>
    Object.hasOwn(variables, name) ? String(variables[name] ?? '') : token,
  );
