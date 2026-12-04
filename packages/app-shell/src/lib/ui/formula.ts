import type { GeneratedExpression } from '@happyvertical/smrt-core';
import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
import { createLocalizedFields } from './fields.ts';
import type { FieldDef } from './types.ts';
/** Display-only expression vocabulary. The database remains the sole evaluator. */
export function createLocalizedFormula(
  t: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { fieldLabel } = createLocalizedFields(t, locale);
  function formulaWords(
    node: GeneratedExpression,
    fields: Record<string, FieldDef | string> = {},
  ): string {
    const phrase = (key: string, vars?: Record<string, unknown>) =>
      t('app_shell.formula.' + key, vars);
    const words = (child: GeneratedExpression) => formulaWords(child, fields);
    const nested = (child: GeneratedExpression) =>
      'op' in child ? `(${words(child)})` : words(child);
    if ('col' in node)
      return fields[node.col]
        ? typeof fields[node.col] === 'string'
          ? String(fields[node.col])
          : fieldLabel(node.col, fields[node.col] as FieldDef)
        : phrase('removed');
    if (!('op' in node) && 'value' in node)
      return node.value === null
        ? phrase('nothing')
        : typeof node.value === 'boolean'
          ? phrase(node.value ? 'yes' : 'no')
          : typeof node.value === 'object' && !(node.value instanceof Date)
            ? node.value.iso
            : String(node.value);
    if ('left' in node) {
      const symbolic: Record<string, string> = {
        add: '+',
        sub: '−',
        mul: '×',
        div: '÷',
      };
      return `${nested(node.left)} ${symbolic[node.op] ?? phrase(node.op)} ${nested(node.right)}`;
    }
    if ('operands' in node) {
      if (['least', 'greatest', 'concat', 'coalesce'].includes(node.op))
        return phrase(node.op === 'concat' ? 'join' : node.op, {
          values: node.operands
            .map(node.op === 'concat' ? nested : words)
            .join(', '),
        });
      return node.operands.map(nested).join(phrase(node.op));
    }
    if (node.op === 'if')
      return phrase('if', {
        condition: words(node.condition),
        yes: words(node.then),
        no: words(node.else),
      });
    if (node.op === 'case')
      return phrase('case', {
        branches: node.branches
          .map((b, i) =>
            phrase(i ? 'otherwiseBranch' : 'branch', {
              condition: words(b.when),
              result: words(b.then),
            }),
          )
          .join(', '),
        fallback: words(node.else),
      });
    if (node.op === 'secondsBetween' || node.op === 'daysBetween')
      return phrase(node.op === 'secondsBetween' ? 'seconds' : 'days', {
        earlier: words(node.earlier),
        later: words(node.later),
      });
    if ('value' in node) {
      const value = nested(node.value);
      if (node.op === 'round')
        return phrase('round', { value, digits: words(node.digits) });
      if (node.op === 'substring')
        return phrase('substring', {
          value,
          start: words(node.start),
          length: words(node.length),
        });
      if (node.op === 'addDays')
        return phrase('addDays', { value, days: words(node.days) });
      return phrase(node.op, { value });
    }
    if ('operand' in node)
      return phrase(node.op, { value: nested(node.operand) });
    return phrase('unknown');
  }
  return { formulaWords };
}
export const { formulaWords } = createLocalizedFormula();
