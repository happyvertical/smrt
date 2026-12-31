/**
 * Message catalog of `src/components/operations/*.svelte`: the words an
 * operation form and its record pager supply themselves. What a form's fields
 * are called comes from the package that wrote the form.
 */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'ui.operations.choose_option': 'Choose an option',
  'ui.operations.row': 'Row {number}',
  'ui.operations.add_row': 'Add a row (optional)',
  'ui.operations.remove_row': 'Remove this row',
  'ui.operations.previous': 'Previous results',
  'ui.operations.more': 'More results',
});
