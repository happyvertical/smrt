<!--
  ProposableChoice: lets an agent propose a choice of a radio group the parent
  draws. Draws nothing; the parent keeps the selection.
-->
<script lang="ts">
import {
  type ControlOption,
  useControlRegistration,
} from '@happyvertical/smrt-ui/forms';

interface Props {
  /** Form field name of the radios. */
  name: string;
  /** What the review calls the choice. */
  label: string;
  /** The choices on the page. */
  options: ControlOption[];
  /** The record the form is about. */
  subject: { type: string; id: string };
  /** The fieldset around the radios. */
  element: HTMLFieldSetElement | undefined;
  /** The selected value, empty for none. */
  value: string | undefined;
  /** Selects a value the person applied. */
  onselect: (value: string) => void;
}

const { name, label, options, subject, element, value, onselect }: Props =
  $props();

const isOption = (next: unknown): next is string =>
  options.some((option) => option.value === next);
const firstRadio = () =>
  element?.querySelector<HTMLInputElement>('input[type="radio"]');

useControlRegistration(() => ({
  controlId: element ? name : undefined,
  subject,
  metadata: {
    kind: 'radio-group',
    label,
    sensitivity: 'public',
    constraints: { required: true },
    options,
  },
  getValue: () => value ?? '',
  // Refused when proposed, so the person is never asked to review it.
  prepareValue: (next) => {
    if (!isOption(next)) throw new Error('staged_value_invalid');
    return next;
  },
  setValue: (next) => {
    if (isOption(next)) onselect(next);
  },
  clear: () => {
    onselect('');
    return true;
  },
  focus: () => firstRadio()?.focus(),
  reveal: () => element?.scrollIntoView?.({ block: 'center' }),
  validateValue: isOption,
  getState: () => ({
    disabled: element?.matches(':disabled') ?? true,
    valid: Boolean(value),
  }),
}));
</script>
