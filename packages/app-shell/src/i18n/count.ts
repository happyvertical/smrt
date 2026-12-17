import { englishTranslate, type InterfaceTranslator } from './translate.js';

const nouns: Record<string, string> = {
  'archived original value': 'app_shell.count.archived_original_value',
  'original stored value': 'app_shell.count.original_stored_value',
  'original text value': 'app_shell.count.original_text_value',
  record: 'app_shell.count.record',
  reference: 'app_shell.count.reference',
  'linked record': 'app_shell.count.linked_record',
  'existing record': 'app_shell.count.existing_record',
  'distinct value': 'app_shell.count.distinct_value',
  value: 'app_shell.count.value',
  'stored value': 'app_shell.count.stored_value',
  'older change': 'app_shell.count.older_change',
  'archived value': 'app_shell.count.archived_value',
  'archived table': 'app_shell.count.archived_table',
  model: 'app_shell.count.model',
  'code method': 'app_shell.count.code_method',
  'starter record': 'app_shell.count.starter_record',
  'inserted record': 'app_shell.count.inserted_record',
  'updated value': 'app_shell.count.updated_value',
  'removed record': 'app_shell.count.removed_record',
  'created linked record': 'app_shell.count.created_linked_record',
  change: 'app_shell.count.change',
  'waiting change': 'app_shell.count.waiting_change',
  'more column': 'app_shell.count.more_column',
  question: 'app_shell.count.question',
  'new workbook sale': 'app_shell.count.new_workbook_sale',
  'workbook sale item': 'app_shell.count.workbook_sale_item',
};
/** Counts use CLDR categories; labels outside this finite interface vocabulary remain user text. */
export function interfaceCount(
  count: number,
  noun: string,
  translate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const category = new Intl.PluralRules(locale).select(count);
  const base = nouns[noun];
  if (!base) return new Intl.NumberFormat(locale).format(count) + ' ' + noun;
  return translate(base + (category === 'one' ? '_one' : '_other'), {
    count: new Intl.NumberFormat(locale).format(count),
  });
}
