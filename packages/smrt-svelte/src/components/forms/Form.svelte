<script lang="ts">
import { L } from '../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import {
  type ControlIdentity,
  type ControlInteractionEvent,
  type ControlInteractionRegistry,
  type ControlKind,
  type ControlRuntimeState,
  type ControlSubject,
  controlProposalProperties,
  createControlInteractionRegistry,
  StagedControlReview,
  setControlInteractionContext,
  stageControlProposals,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { onDestroy, untrack } from 'svelte';
import type { HTMLFormAttributes } from 'svelte/elements';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import { useSTT } from '../../hooks/useSTT.svelte.js';
import { M } from '../../i18n/strings.forms.js';
import { logger } from '../../internal/logger.js';
import {
  type FieldDefinition,
  type SMRTFormContext,
  setFormContext,
} from '../../state/form-context.js';
import { useWebMcpTool } from '../../web/webmcp.svelte.js';
import { tryGetWebMcpUiContext } from '../../web/webmcp-ui-context.js';
import { useProposalReveal } from './reveal-proposals.svelte.js';
import type { LLMModelId, STTAdapterType } from './types.js';

/**
 * A SvelteKit-style form action: `enhance` from `$app/forms` fits as-is, or
 * wrap it to pass a submit function (`(form) => enhance(form, submit)`).
 */
export type FormEnhance = (
  form: HTMLFormElement,
  // biome-ignore lint/suspicious/noConfusingVoidType: an action may return nothing, like Svelte's own Action type.
) => void | { destroy?: () => void };

export interface Props
  extends Omit<
    HTMLFormAttributes,
    'children' | 'class' | 'id' | 'name' | 'method' | 'action' | 'onsubmit'
  > {
  /** Form children */
  children: Snippet;
  /** Show mode toggle button */
  showModeToggle?: boolean;
  /** Show form-level listen button */
  showFormListen?: boolean;
  /** Silence timeout in seconds before stopping */
  silenceTimeout?: number;
  /** STT adapter type */
  sttAdapter?: STTAdapterType;
  /** LLM model for extraction (or 'none' for regex-only) */
  llmModel?: LLMModelId;
  /** Called when form is submitted (if provided, prevents native submission) */
  onsubmit?: (data: Record<string, unknown>) => void | Promise<void>;
  /** Let WebMCP propose field changes for local human review. */
  webmcp?: boolean | { name?: string; description?: string };
  /** Collection/model identity used when naming the generated intent. */
  collection?: string;
  /** HTTP method for native form submission (default: GET) */
  method?: 'GET' | 'POST' | 'get' | 'post' | 'dialog';
  /** Form action URL for native form submission */
  action?: string;
  /** Stable identity used by control/agent interaction adapters. */
  formId?: string;
  /** Default record-qualified identity for registered fields. */
  subject?: ControlSubject;
  /** Registry for form control interactions and staged edits. */
  interactionRegistry?: ControlInteractionRegistry;
  /** Called when a form control interaction event occurs. */
  oninteraction?: (event: ControlInteractionEvent) => void;
  /** Render the built-in human review surface for staged changes. */
  stagedReview?: boolean;
  /**
   * Bring an agent's proposal to the person when its review is out of sight:
   * open closed `<details>`, scroll to it and announce it (default true).
   * Focus never moves.
   */
  revealProposals?: boolean;
  /** HTML id attribute for the form element. */
  id?: string;
  /** HTML name attribute for the form element. */
  name?: string;
  /** CSS classes to apply to the form element. */
  class?: string;
  /**
   * Progressive-enhancement action applied to the rendered `<form>` — pass
   * SvelteKit's `enhance` (`<Form enhance={enhance}>`). A component cannot
   * take `use:`, so this is the `use:enhance` equivalent; attachments
   * (`{@attach …}`) and every other native form attribute (`enctype`,
   * `novalidate`, `aria-*`, `data-*`, `autocomplete`, …) pass straight through.
   */
  enhance?: FormEnhance;
}

const {
  children,
  showModeToggle = false,
  showFormListen = false,
  silenceTimeout = 5,
  sttAdapter = 'whisper-wasm',
  llmModel = 'none',
  onsubmit,
  webmcp,
  collection,
  method,
  action,
  formId,
  subject,
  interactionRegistry,
  oninteraction,
  stagedReview = true,
  revealProposals = true,
  id,
  name,
  class: className = '',
  enhance,
  ...formAttributes
}: Props = $props();

/** Apply the consumer's `enhance` action; re-run it when the action changes. */
function applyEnhance(form: HTMLFormElement, initial: FormEnhance | undefined) {
  let current = initial;
  let handle = current?.(form);
  return {
    update(next: FormEnhance | undefined) {
      if (next === current) return;
      if (handle) handle.destroy?.();
      current = next;
      handle = current?.(form);
    },
    destroy() {
      if (handle) handle.destroy?.();
    },
  };
}

const app = useAppState();
const stt = useSTT();
const instanceId = $props.id();
const generatedFormId = `smrt-form-${instanceId}`;
const localInteractionRegistry = createControlInteractionRegistry();
const providerWebMcpUi = tryGetWebMcpUiContext();
const resolvedFormId = $derived(formId ?? id ?? name ?? generatedFormId);
const resolvedInteractionRegistry = $derived(
  interactionRegistry ??
    (providerWebMcpUi?.enabled
      ? providerWebMcpUi.controlRegistry
      : undefined) ??
    localInteractionRegistry,
);
interface InteractionRegistration {
  field: FieldDefinition;
  subject: ControlSubject | undefined;
  identity: ControlIdentity;
  ownershipKey: string;
  disposeRegistration: () => void;
  restoreAttributes: () => void;
}
const interactionDisposers = new Map<string, InteractionRegistration>();
let activeInteractionRegistry: ControlInteractionRegistry | undefined;
let activeInteractionFormId: string | undefined;
let formElement = $state<HTMLFormElement | null>(null);

setControlInteractionContext({
  get formId() {
    return resolvedFormId;
  },
  get registry() {
    return resolvedInteractionRegistry;
  },
});

$effect(() => {
  if (!oninteraction) return;
  return resolvedInteractionRegistry.subscribe((event) => {
    if (event.identity.formId !== resolvedFormId) return;
    try {
      oninteraction(event);
    } catch (error) {
      logger.warn('Form: interaction observer failed', { error });
    }
  });
});

// Internal state
let fields = $state<Map<string, FieldDefinition>>(new Map());
const fieldGenerations = new Map<string, symbol>();
const fieldRegistrationOrder = new Map<
  string,
  Array<{ field: FieldDefinition; generation: symbol }>
>();
let isFormListening = $state(false);
let isExtracting = $state(false);
let spokenText = $state('');
let extractError = $state<string | (() => string) | null>(null);
let lastSpeechTime = $state(0);
let silenceTimer: ReturnType<typeof setTimeout> | null = null;
let audioLevelInterval: ReturnType<typeof setInterval> | null = null;
let audioContext: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let levelMonitorStream: MediaStream | null = null;

const isSmrt = $derived(app.state.mode === 'smrt');

function interactionKind(field: FieldDefinition): ControlKind {
  if (field.interactionKind) return field.interactionKind;
  switch (field.type) {
    case 'text':
    case 'email':
    case 'number':
    case 'checkbox':
    case 'select':
    case 'textarea':
      return field.type;
    case 'datetime':
      return 'datetime';
    default:
      return 'custom';
  }
}

function fieldRuntimeState(field: FieldDefinition): ControlRuntimeState {
  const controls = fieldControls(field);
  const domState: ControlRuntimeState = {
    disabled:
      controls.length > 0
        ? controls.some((control) => control.matches(':disabled'))
        : undefined,
    readonly:
      controls.some(
        (control) => 'readOnly' in control && control.readOnly === true,
      ) || undefined,
  };
  const declaredState = field.getState?.() ?? {};
  return {
    ...domState,
    ...declaredState,
    disabled: domState.disabled === true || declaredState.disabled === true,
    readonly: domState.readonly === true || declaredState.readonly === true,
  };
}

function fieldControls(field: FieldDefinition) {
  if (!formElement) return [];
  const controls = Array.from(formElement.elements).filter(
    (
      control,
    ): control is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      (control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement) &&
      control.type !== 'hidden',
  );
  if (field.ownerToken) {
    return controls.filter(
      (control) =>
        control
          .closest('[data-smrt-field-owner]')
          ?.getAttribute('data-smrt-field-owner') === field.ownerToken,
    );
  }
  // Custom registrations without an owner token retain exact-name support,
  // but never claim composite-looking sibling controls heuristically.
  const exactControls = controls.filter(
    (control) => control.name === field.name,
  );
  const hasExactId = exactControls.some((control) => control.id === field.name);
  return hasExactId
    ? exactControls.filter((control) => control.id === field.name)
    : exactControls;
}

function decorateFieldControls(
  field: FieldDefinition,
  currentFormId: string,
  resolvedSubject: ControlSubject | undefined,
): () => void {
  const attributes = new Map<string, string | undefined>([
    ['data-smrt-control', field.controlId ?? field.name],
    ['data-smrt-form', currentFormId],
    ['data-smrt-subject-type', resolvedSubject?.type],
    ['data-smrt-subject-id', resolvedSubject?.id],
  ]);
  const controls = fieldControls(field).map((control) => ({
    control,
    previous: new Map(
      Array.from(attributes.keys(), (attribute) => [
        attribute,
        control.getAttribute(attribute),
      ]),
    ),
  }));
  for (const { control } of controls) {
    try {
      for (const [attribute, next] of attributes) {
        if (next === undefined) control.removeAttribute(attribute);
        else control.setAttribute(attribute, next);
      }
    } catch (error) {
      for (const { control: assignedControl, previous } of controls) {
        for (const attribute of attributes.keys()) {
          const original = previous.get(attribute);
          if (original === null || original === undefined) {
            assignedControl.removeAttribute(attribute);
          } else {
            assignedControl.setAttribute(attribute, original);
          }
        }
      }
      throw error;
    }
  }
  return () => {
    for (const { control, previous } of controls) {
      for (const [attribute, assigned] of attributes) {
        if (control.getAttribute(attribute) !== (assigned ?? null)) continue;
        const original = previous.get(attribute);
        if (original === null || original === undefined) {
          control.removeAttribute(attribute);
        } else {
          control.setAttribute(attribute, original);
        }
      }
    }
  };
}

function recordDirectUserEdit(event: Event) {
  if (!event.isTrusted) return;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const field = Array.from(fields.values()).find((candidate) =>
    fieldControls(candidate).includes(
      target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
    ),
  );
  if (!field) {
    // A smrt-ui primitive (Input, Select, Combobox, …) registered itself
    // through the control context; its element carries the address.
    const control = target.closest<HTMLElement>('[data-smrt-control]');
    const controlId = control?.dataset.smrtControl;
    if (!control || !controlId) return;
    resolvedInteractionRegistry.recordUserEdit?.({
      formId: resolvedFormId,
      controlId,
      subject:
        control.dataset.smrtSubjectType && control.dataset.smrtSubjectId
          ? {
              type: control.dataset.smrtSubjectType,
              id: control.dataset.smrtSubjectId,
            }
          : undefined,
    });
    return;
  }
  resolvedInteractionRegistry.recordUserEdit?.({
    formId: resolvedFormId,
    controlId: field.controlId ?? field.name,
    subject: resolvedFieldSubject(field),
  });
}

$effect(() => {
  const form = formElement;
  if (!form) return;
  form.addEventListener('input', recordDirectUserEdit);
  form.addEventListener('change', recordDirectUserEdit);
  return () => {
    form.removeEventListener('input', recordDirectUserEdit);
    form.removeEventListener('change', recordDirectUserEdit);
  };
});

function registerInteraction(
  registry: ControlInteractionRegistry,
  currentFormId: string,
  field: FieldDefinition,
  resolvedSubject: ControlSubject | undefined,
  previous?: InteractionRegistration,
): InteractionRegistration | undefined {
  const identity = {
    formId: currentFormId,
    controlId: field.controlId ?? field.name,
    subject: resolvedSubject,
  };
  const replacesOwnedIdentity =
    previous !== undefined && sameRegistryIdentity(previous.identity, identity);
  const ownershipKey = Array.from(fields.keys()).sort().join('\0');
  if (registry.get(identity) && !replacesOwnedIdentity) {
    logger.warn('Form: duplicate interaction identity rejected', { identity });
    return undefined;
  }
  // Restore the old DOM decoration while its registry generation is still
  // active. This makes either decoration or registration failure recoverable.
  if (replacesOwnedIdentity) {
    previous.restoreAttributes();
  }
  let restoreAttributes: () => void;
  try {
    restoreAttributes = decorateFieldControls(
      field,
      currentFormId,
      resolvedSubject,
    );
  } catch (error) {
    if (replacesOwnedIdentity) {
      previous.restoreAttributes = decorateFieldControls(
        previous.field,
        previous.identity.formId,
        previous.subject,
      );
    }
    throw error;
  }
  let disposeRegistration: () => void;
  try {
    disposeRegistration = registry.register({
      identity,
      metadata: {
        kind: interactionKind(field),
        get label() {
          return field.label;
        },
        get description() {
          return field.description;
        },
        get sensitivity() {
          return field.sensitivity ?? 'public';
        },
        get readable() {
          return field.readable;
        },
        get writable() {
          return field.writable;
        },
        get constraints() {
          return field.constraints;
        },
        get options() {
          return field.options;
        },
        get unit() {
          return field.unit;
        },
      },
      getValue: field.getValue,
      setValue: field.setValue,
      setValueWithContext: field.setValueWithContext,
      // The registry calls this inside its stage retry loop, so partial
      // structured proposals merge with the latest stable human value.
      prepareValue: (value) => prepareInteractionValue(field, value),
      prepareReviewedValue: field.prepareReviewedValue,
      clear:
        field.clear ??
        (() => {
          field.setValue('');
        }),
      focus:
        field.focus ??
        (() =>
          fieldControls(field)
            .find((control) => !control.disabled)
            ?.focus()),
      reveal: field.reveal,
      highlight: field.highlight,
      validate: field.validate,
      validateValue: field.validateValue,
      getState: () => fieldRuntimeState(field),
    });
  } catch (error) {
    restoreAttributes();
    if (replacesOwnedIdentity) {
      previous.restoreAttributes = decorateFieldControls(
        previous.field,
        previous.identity.formId,
        previous.subject,
      );
    }
    throw error;
  }
  // Install the same-key replacement before retiring the old registry
  // generation, making the old disposer a no-op and preserving internal state.
  if (replacesOwnedIdentity) previous.disposeRegistration();
  return {
    field,
    subject: resolvedSubject,
    identity,
    ownershipKey,
    disposeRegistration,
    restoreAttributes,
  };
}

function disposeInteraction(registration: InteractionRegistration): void {
  registration.disposeRegistration();
  registration.restoreAttributes();
}

function sameRegistryIdentity(
  left: ControlIdentity,
  right: ControlIdentity,
): boolean {
  return (
    left.formId === right.formId &&
    left.controlId === right.controlId &&
    left.subject?.type === right.subject?.type &&
    left.subject?.id === right.subject?.id
  );
}

function resolvedFieldSubject(
  field: FieldDefinition,
): ControlSubject | undefined {
  const current = field.subject ?? subject;
  return current
    ? { type: current.type, id: current.id, label: current.label }
    : undefined;
}

function sameSubject(
  left: ControlSubject | undefined,
  right: ControlSubject | undefined,
): boolean {
  return (
    left?.type === right?.type &&
    left?.id === right?.id &&
    left?.label === right?.label
  );
}

let interactionRegistryRevision = $state(0);

$effect(() => {
  const registry = resolvedInteractionRegistry;
  return registry.subscribe((event) => {
    if (
      event.type === 'registered' ||
      event.type === 'unregistered' ||
      (event.type === 'refreshed' && event.identity.formId === resolvedFormId)
    ) {
      interactionRegistryRevision =
        untrack(() => interactionRegistryRevision) + 1;
    }
  });
});

$effect(() => {
  const registry = resolvedInteractionRegistry;
  const currentFormId = resolvedFormId;
  const currentFields = new Map(fields);
  const currentOwnershipKey = Array.from(currentFields.keys())
    .sort()
    .join('\0');
  void interactionRegistryRevision;
  if (
    activeInteractionRegistry !== registry ||
    activeInteractionFormId !== currentFormId
  ) {
    for (const registration of interactionDisposers.values()) {
      disposeInteraction(registration);
    }
    interactionDisposers.clear();
    activeInteractionRegistry = registry;
    activeInteractionFormId = currentFormId;
  }
  for (const [name, registration] of interactionDisposers) {
    const nextField = currentFields.get(name);
    if (!nextField) {
      disposeInteraction(registration);
      interactionDisposers.delete(name);
      continue;
    }
    const nextSubject = resolvedFieldSubject(nextField);
    if (
      nextField === registration.field &&
      sameSubject(registration.subject, nextSubject) &&
      registry.get(registration.identity)
    ) {
      continue;
    }
    const nextIdentity = {
      formId: currentFormId,
      controlId: nextField.controlId ?? nextField.name,
      subject: nextSubject,
    };
    if (!sameRegistryIdentity(registration.identity, nextIdentity)) {
      disposeInteraction(registration);
      interactionDisposers.delete(name);
    }
  }
  for (const [name, field] of currentFields) {
    const previous = interactionDisposers.get(name);
    if (
      previous?.field === field &&
      previous.ownershipKey === currentOwnershipKey &&
      sameSubject(previous.subject, resolvedFieldSubject(field)) &&
      registry.get(previous.identity)
    )
      continue;
    const resolvedSubject = resolvedFieldSubject(field);
    const registration = registerInteraction(
      registry,
      currentFormId,
      field,
      resolvedSubject,
      previous,
    );
    if (!registration) continue;
    interactionDisposers.set(name, registration);
  }
});

// Field metadata and DOM-backed runtime state are live getters. Notify review
// consumers when either changes so hidden staged entries disappear immediately
// without unregistering the internal proposal needed for trusted discard.
$effect(() => {
  const registry = resolvedInteractionRegistry;
  const currentFormId = resolvedFormId;
  for (const field of fields.values()) {
    void field.label;
    void field.description;
    void field.sensitivity;
    void field.readable;
    void field.writable;
    void field.constraints;
    void field.options;
    void field.unit;
    const state = fieldRuntimeState(field);
    void state.disabled;
    void state.readonly;
  }
  registry.refresh?.(currentFormId);
});

// Create form context
const formContext: SMRTFormContext = {
  get mode() {
    return app.state.mode === 'smrt' ? 'smrt' : 'default';
  },
  registerField(field: FieldDefinition) {
    const registeredName = field.name;
    const generation = Symbol(registeredName);
    const registrations = fieldRegistrationOrder.get(registeredName) ?? [];
    const registration = { field, generation };
    registrations.push(registration);
    fieldRegistrationOrder.set(registeredName, registrations);
    const currentFields = untrack(() => fields);
    currentFields.set(registeredName, field);
    fieldGenerations.set(registeredName, generation);
    fields = new Map(currentFields); // Trigger reactivity
    return () => {
      const orderedRegistrations = fieldRegistrationOrder.get(registeredName);
      const registrationIndex = orderedRegistrations?.indexOf(registration);
      if (registrationIndex !== undefined && registrationIndex >= 0) {
        orderedRegistrations?.splice(registrationIndex, 1);
        if (orderedRegistrations?.length === 0) {
          fieldRegistrationOrder.delete(registeredName);
        }
      }
      if (fieldGenerations.get(registeredName) !== generation) return;
      const registeredFields = untrack(() => fields);
      if (registeredFields.get(registeredName) !== field) return;
      const previousRegistration = orderedRegistrations?.at(-1);
      if (previousRegistration) {
        fieldGenerations.set(registeredName, previousRegistration.generation);
        registeredFields.set(registeredName, previousRegistration.field);
      } else {
        fieldGenerations.delete(registeredName);
        registeredFields.delete(registeredName);
      }
      fields = new Map(registeredFields);
    };
  },
  unregisterField(name: string) {
    const registrations = fieldRegistrationOrder.get(name);
    const registration = registrations?.pop();
    if (registrations?.length === 0) fieldRegistrationOrder.delete(name);
    if (!registration) return;
    if (fieldGenerations.get(name) !== registration.generation) return;
    const registeredFields = untrack(() => fields);
    if (registeredFields.get(name) !== registration.field) return;
    const previousRegistration = registrations?.at(-1);
    if (previousRegistration) {
      fieldGenerations.set(name, previousRegistration.generation);
      registeredFields.set(name, previousRegistration.field);
    } else {
      fieldGenerations.delete(name);
      registeredFields.delete(name);
    }
    fields = new Map(registeredFields);
  },
  getFieldSchema() {
    return Array.from(fields.values());
  },
  get isFormListening() {
    return isFormListening;
  },
  get isExtracting() {
    return isExtracting;
  },
  toggleListening: () => toggleFormListening(),
  get interactionRegistry() {
    return resolvedInteractionRegistry;
  },
  get formId() {
    return resolvedFormId;
  },
};

function webMcpFieldSchema(field: FieldDefinition): Record<string, unknown> {
  let schema: Record<string, unknown>;
  if (field.webMcpSchema) {
    schema = { ...field.webMcpSchema };
  } else {
    switch (field.type) {
      case 'measurement':
        schema = {
          type: 'object',
          additionalProperties: false,
          properties: {
            value: {
              type: 'number',
              ...(field.constraints?.min !== undefined
                ? { minimum: Number(field.constraints.min) }
                : {}),
              ...(field.constraints?.max !== undefined
                ? { maximum: Number(field.constraints.max) }
                : {}),
            },
            unit: {
              type: 'string',
              enum: ['ft', 'in', 'm', 'cm', 'mm', 'yd'],
            },
          },
          ...(field.constraints?.required
            ? { required: ['value', 'unit'] }
            : {}),
        };
        break;
      case 'daterange':
        schema = {
          type: 'object',
          additionalProperties: false,
          properties: {
            startDate: { type: 'string' },
            endDate: { type: 'string' },
          },
          ...(field.constraints?.required
            ? { required: ['startDate', 'endDate'] }
            : {}),
        };
        break;
      case 'address':
        schema = {
          type: 'object',
          additionalProperties: false,
          properties: {
            street: { type: 'string' },
            city: { type: 'string' },
            province: { type: 'string' },
            postalCode: { type: 'string' },
            country: { type: 'string' },
          },
          ...(field.constraints?.required
            ? {
                required: [
                  'street',
                  'city',
                  'province',
                  'postalCode',
                  'country',
                ],
              }
            : {}),
        };
        break;
      case 'number':
        schema = { type: 'number' };
        break;
      case 'money':
        schema = {
          type: 'integer',
          description: t(L['ui.form.money_units_description']),
        };
        break;
      case 'checkbox':
        schema = { type: 'boolean' };
        break;
      default:
        schema = { type: 'string' };
    }
  }

  if (field.label) schema.title = field.label;
  if (field.description) {
    schema.description =
      field.type === 'money'
        ? t(L['ui.form.money_units_field'], { description: field.description })
        : field.description;
  }
  if (field.options) {
    schema.enum = field.options.map((option) => option.value);
  }
  if (
    (schema.type === 'number' || schema.type === 'integer') &&
    field.constraints?.min !== undefined
  ) {
    schema.minimum = Number(field.constraints.min);
  }
  if (
    (schema.type === 'number' || schema.type === 'integer') &&
    field.constraints?.max !== undefined
  ) {
    schema.maximum = Number(field.constraints.max);
  }
  if (schema.type === 'string' && field.constraints?.minLength !== undefined) {
    schema.minLength = field.constraints.minLength;
  }
  if (schema.type === 'string' && field.constraints?.maxLength !== undefined) {
    schema.maxLength = field.constraints.maxLength;
  }
  if (schema.type === 'string' && field.constraints?.pattern) {
    schema.pattern = field.constraints.pattern;
  }
  return schema;
}

function structuredProposalProperties(
  field: FieldDefinition,
): Record<string, unknown> | undefined {
  return (
    webMcpFieldSchema(field) as {
      properties?: Record<string, unknown>;
    }
  ).properties;
}

function prepareInteractionValue(field: FieldDefinition, value: unknown) {
  let preparedValue = value;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const properties = structuredProposalProperties(field);
    if (properties) {
      const currentValue = field.getValue();
      const currentObject =
        currentValue !== null &&
        typeof currentValue === 'object' &&
        !Array.isArray(currentValue)
          ? (currentValue as Record<string, unknown>)
          : undefined;
      const projectedCurrent = currentObject
        ? Object.fromEntries(
            Object.entries(currentObject).filter(([key]) =>
              Object.hasOwn(properties, key),
            ),
          )
        : {};
      // WebMCP sanitizes its transport payload before it enters the registry.
      // Preserve unknown members from direct registry callers so the field's
      // validator can reject them rather than silently laundering them away.
      preparedValue = { ...projectedCurrent, ...value };
    }
  }
  if (
    field.type === 'measurement' &&
    preparedValue !== null &&
    typeof preparedValue === 'object' &&
    !Array.isArray(preparedValue) &&
    !('unit' in preparedValue) &&
    field.unit
  ) {
    preparedValue = { ...preparedValue, unit: field.unit };
  }
  return field.prepareValue ? field.prepareValue(preparedValue) : preparedValue;
}

/** Registry control ids owned by fields registered through this Form. */
function richFieldControlIds(): Set<string> {
  const ids = new Set<string>();
  for (const field of fields.values()) {
    ids.add(field.controlId ?? field.name);
    ids.add(field.name);
  }
  return ids;
}

function formInputSchema(): Record<string, unknown> {
  void interactionRegistryRevision;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const field of fields.values()) {
    const state = fieldRuntimeState(field);
    if (
      field.sensitivity === 'secret' ||
      field.writable === false ||
      state.disabled ||
      state.readonly
    )
      continue;
    properties[field.name] = webMcpFieldSchema(field);
    if (field.constraints?.required) required.push(field.name);
  }

  // Every other control mounted in this form — smrt-ui primitives
  // (FormGroup + Input/Select/Textarea/Combobox/…) and composites registered
  // through useControlRegistration — proposes through the same tool.
  for (const [controlId, schema] of Object.entries(
    controlProposalProperties(resolvedInteractionRegistry, resolvedFormId, {
      exclude: richFieldControlIds(),
    }),
  )) {
    if (!Object.hasOwn(properties, controlId)) properties[controlId] = schema;
  }

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

// Provide context to children
setFormContext(formContext);

async function submitCurrentForm(): Promise<string> {
  const data: Record<string, unknown> = {};
  let valid = true;
  const fieldSnapshot = Array.from(fields);

  // Snapshot every field before running a validator: a validator may await,
  // while the user can continue editing later controls. The submit handler must
  // receive one coherent gesture-time payload, not a mixture of revisions.
  for (const [name, field] of fieldSnapshot) {
    data[name] = field.getValue();
    if (
      field.constraints?.required &&
      (data[name] === '' || data[name] == null)
    ) {
      valid = false;
    }
  }

  for (const [, field] of fieldSnapshot) {
    if (field.validate) {
      try {
        const validation = field.validate();
        valid =
          (typeof validation === 'boolean' ? validation : await validation) &&
          valid;
      } catch {
        valid = false;
      }
    }
  }
  if (!valid) return t(L['ui.localized.form.validation_failed']);
  if (!onsubmit) return t(L['ui.localized.form.no_submit_handler_configured']);

  await onsubmit(data);
  return t(L['ui.localized.form.submitted_successfully']);
}

const proposals = useProposalReveal(() => ({
  registry: resolvedInteractionRegistry,
  formId: resolvedFormId,
  root: formElement,
  enabled: revealProposals,
}));

async function stageForWebMcp(args: Record<string, unknown>): Promise<string> {
  const richArgs: Record<string, unknown> = {};
  const controlArgs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args ?? {})) {
    if (fields.has(key)) richArgs[key] = value;
    else controlArgs[key] = value;
  }
  const controlResult =
    Object.keys(controlArgs).length > 0
      ? await stageControlProposals(
          resolvedInteractionRegistry,
          resolvedFormId,
          controlArgs,
          { source: 'agent', actorId: 'webmcp' },
          { exclude: richFieldControlIds() },
        )
      : undefined;
  const commands = Object.entries(richArgs).flatMap(([name, value]) => {
    const field = fields.get(name);
    const state = field ? fieldRuntimeState(field) : undefined;
    if (
      !field ||
      field.sensitivity === 'secret' ||
      field.writable === false ||
      state?.disabled ||
      state?.readonly
    ) {
      return [];
    }
    let sanitizedValue = value;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const properties = structuredProposalProperties(field);
      if (properties) {
        sanitizedValue = Object.fromEntries(
          Object.entries(value).filter(([key]) =>
            Object.hasOwn(properties, key),
          ),
        );
      }
    }
    return [
      {
        action: 'stage' as const,
        identity: {
          formId: resolvedFormId,
          controlId: field.controlId ?? field.name,
          subject: field.subject ?? subject,
        },
        value: sanitizedValue,
      },
    ];
  });
  const controlStaged = controlResult?.staged ?? 0;
  const controlRejected = controlResult?.rejected.length ?? 0;
  if (commands.length === 0 && controlStaged + controlRejected === 0) {
    return t(L['ui.localized.form.no_reviewable_changes_provided']);
  }

  const context = { source: 'agent' as const, actorId: 'webmcp' };
  let batch;
  if (commands.length === 0) {
    batch = { ok: true, results: [] };
  } else if (resolvedInteractionRegistry.executeBatch) {
    batch = await resolvedInteractionRegistry.executeBatch(commands, context);
  } else {
    const results = [];
    for (const command of commands) {
      results.push(await resolvedInteractionRegistry.execute(command, context));
    }
    batch = { ok: results.every((result) => result.ok), results };
  }
  const completed =
    batch.results.filter((result) => result.ok).length + controlStaged;
  const rejected =
    batch.results.length -
    batch.results.filter((result) => result.ok).length +
    controlRejected;
  return rejected === 0
    ? t(completed === 1 ? L['ui.form.staged_one'] : L['ui.form.staged_other'], {
        count: new Intl.NumberFormat(packageI18n.locale).format(completed),
      })
    : t(L['ui.form.staged_rejected'], {
        count: new Intl.NumberFormat(packageI18n.locale).format(completed),
        rejected: new Intl.NumberFormat(packageI18n.locale).format(rejected),
      });
}

// WebMCP tool names allow [A-Za-z0-9_-]; replace only other characters so
// already-valid default names keep their exact spelling (#3302).
function defaultStageToolName(base: string): string {
  const safe = base.replace(/[^A-Za-z0-9_-]+/g, '_');
  return `${safe || 'form'}_stage_changes`;
}

useWebMcpTool(
  () => {
    if (!webmcp) return null;
    const options = typeof webmcp === 'object' ? webmcp : {};
    return {
      name: options.name ?? defaultStageToolName(collection ?? resolvedFormId),
      description:
        options.description ??
        t(L['ui.form.propose_changes'], {
          form: collection ?? name ?? resolvedFormId,
        }),
      inputSchema: formInputSchema(),
      // This tool only ever stages a proposal into local review state — it
      // never writes or submits data on its own (a human gesture still
      // applies it) — so it is write-class, not destructive.
      annotations: { readOnlyHint: false, destructiveHint: false },
      execute: (args) => proposals.during(() => stageForWebMcp(args)),
    };
  },
  // `<Form webmcp>` is an explicit component-level opt-in, so it supplies
  // its own `['read', 'write']` fallback for when no Provider ancestor
  // declares an `effects` policy. A Provider's explicit policy still wins
  // when present — a narrower Provider policy fails closed over this
  // default — and this default never includes `destructive`.
  { effects: ['read', 'write'] },
);

// Clean up extracted values based on field type
function cleanValue(value: unknown, fieldType: string): unknown {
  if (typeof value !== 'string') return value;

  let cleaned = value.trim();

  switch (fieldType) {
    case 'text':
      // Remove trailing periods from names
      cleaned = cleaned.replace(/\.$/, '');
      // Remove common speech artifacts
      cleaned = cleaned.replace(/^(my |the |it's |is )/i, '');
      break;
    case 'email':
      // Ensure email is properly formatted
      cleaned = cleaned
        .toLowerCase()
        .replace(/\s+at\s+/gi, '@')
        .replace(/\bat\b/gi, '@')
        .replace(/\s+dot\s+/gi, '.')
        .replace(/\bdot\b/gi, '.')
        .replace(/\s+/g, '');
      break;
  }

  return cleaned;
}

// Regex-based extraction from spoken text
function extractFieldsFromText(text: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const fieldDefs = Array.from(fields.values());

  // Normalize text: remove commas, extra spaces
  const normalized = text.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();

  // Build list of all field triggers for boundary detection
  const allTriggers: string[] = [];
  for (const f of fieldDefs) {
    allTriggers.push(f.name.toLowerCase());
    if (f.label) {
      allTriggers.push(f.label.toLowerCase().replace(/\s+/g, '\\s+'));
    }
  }

  for (const field of fieldDefs) {
    const name = field.name.toLowerCase();
    const label = field.label?.toLowerCase() || '';

    // Build trigger patterns for this field
    // For "email" field with label "Email Address", match both:
    // - "email ..."
    // - "email address ..."
    const triggers: string[] = [];

    // Add label first (more specific, e.g., "email address")
    if (label) {
      triggers.push(label.replace(/\s+/g, '\\s+'));
    }
    // Add field name
    triggers.push(name);

    // Build boundary pattern (other field triggers)
    const otherTriggers = allTriggers.filter(
      (t) => t !== name && t !== label.replace(/\s+/g, '\\s+'),
    );
    const boundaryPattern =
      otherTriggers.length > 0
        ? `(?=\\s+(?:${otherTriggers.join('|')})|$)`
        : '$';

    for (const trigger of triggers) {
      // Match: trigger followed by optional "is", then capture value until boundary
      const pattern = new RegExp(
        `(?:^|\\s)${trigger}\\s+(?:is\\s+|and\\s+)?(.+?)${boundaryPattern}`,
        'i',
      );
      const match = normalized.match(pattern);

      if (match?.[1]) {
        let value = match[1].trim();

        // Remove trailing punctuation
        value = value.replace(/[.,!?]+$/, '').trim();

        // Clean up based on field type
        if (field.type === 'email') {
          value = value
            .toLowerCase()
            .replace(/\s+at\s+/gi, '@')
            .replace(/\bat\b/gi, '@')
            .replace(/\s+dot\s+/gi, '.')
            .replace(/\bdot\b/gi, '.')
            .replace(/\s+/g, '');
        }

        if (value) {
          result[field.name] = value;
          break; // Found value for this field, move to next
        }
      }
    }
  }

  return result;
}

// Extract fields from spoken text
// Currently uses regex-only since small local LLMs produce unreliable output
async function extractFields(text: string): Promise<Record<string, unknown>> {
  // Use regex extraction directly - fast and reliable
  // TODO: Add LLM enhancement when larger models are available
  const result = extractFieldsFromText(text);
  return result;
}

function currentDictationField(name: string, generation: symbol | undefined) {
  if (
    !formElement ||
    !generation ||
    fieldGenerations.get(name) !== generation
  ) {
    return undefined;
  }

  const field = fields.get(name);
  if (!field || field.writable === false) return undefined;

  const { disabled, readonly } = fieldRuntimeState(field);
  return disabled || readonly ? undefined : field;
}

async function applyExtractedValues(
  values: Record<string, unknown>,
  targetGenerations: ReadonlyMap<string, symbol>,
) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;

    const generation = targetGenerations.get(name);
    const field = currentDictationField(name, generation);
    if (!field) continue;

    const cleanedValue = cleanValue(value, field.type);
    try {
      const preparedValue = field.prepareExtractedValue
        ? await field.prepareExtractedValue(cleanedValue)
        : (field.prepareValue?.(cleanedValue) ?? cleanedValue);
      if (currentDictationField(name, generation) === field) {
        field.setValue(preparedValue);
      }
    } catch (error) {
      // One uncanonicalizable transcript fragment must not abort later
      // extracted fields or expose an internal preparation error to the UI.
      logger.warn('Form: skipped invalid extracted field value', {
        field: name,
        error,
      });
    }
  }
}

// Reset silence timer
function resetSilenceTimer() {
  if (silenceTimer) {
    clearTimeout(silenceTimer);
  }
  lastSpeechTime = Date.now();
  silenceTimer = setTimeout(() => {
    if (isFormListening) {
      stopFormListening();
    }
  }, silenceTimeout * 1000);
}

// Start monitoring audio levels to detect speech (for Whisper which has no interim results)
async function startAudioLevelMonitoring(stream: MediaStream) {
  try {
    levelMonitorStream = stream;
    audioContext = new AudioContext();

    // Ensure AudioContext is running (may be suspended until user interaction)
    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.3;

    const source = audioContext.createMediaStreamSource(stream);
    source.connect(analyser);

    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    const SPEECH_THRESHOLD = 20; // Lowered from 30 for better sensitivity

    audioLevelInterval = setInterval(() => {
      if (!analyser || !isFormListening) return;

      analyser.getByteFrequencyData(dataArray);
      const average = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;

      if (average > SPEECH_THRESHOLD) {
        // Speech detected - reset silence timer
        resetSilenceTimer();
      }
    }, 200); // Check every 200ms
  } catch (err) {
    // Audio-level monitoring is a silence-detection enhancement, not the
    // recording path itself — surface the failure but don't abort listening.
    // A getUserMedia/AudioContext denial here usually means mic-permission
    // issues the user needs to see (C3).
    extractError =
      err instanceof Error
        ? () =>
            t(L['ui.form.microphone_monitoring_detail'], {
              message: err.message,
            })
        : () => t(L['ui.localized.form.microphone_monitoring_unavailable']);
    logger.warn('Form: audio-level monitoring failed to start', { error: err });
  }
}

// Stop audio level monitoring
function stopAudioLevelMonitoring() {
  if (audioLevelInterval) {
    clearInterval(audioLevelInterval);
    audioLevelInterval = null;
  }
  if (levelMonitorStream) {
    for (const track of levelMonitorStream.getTracks()) {
      track.stop();
    }
    levelMonitorStream = null;
  }
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
    analyser = null;
  }
}

// Check for "done" keyword
function checkForDoneKeyword(text: string): boolean {
  const lowerText = text.toLowerCase();
  // Check if the last word is "done" or ends with "done"
  return lowerText.endsWith('done') || lowerText.endsWith('done.');
}

// Guard to prevent multiple simultaneous stop calls
let isStopping = false;
// Guard to prevent premature stop during startup
let isStarting = false;
// Timestamp of last stop to prevent immediate restart
let lastStopTime = 0;
const RESTART_COOLDOWN_MS = 1000; // 1 second cooldown after stopping
// Track the last processed STT result to avoid re-processing stale results
let lastProcessedResult = '';

// Watch STT results while form is listening
// Only track speech and check for "done" - extraction happens at the end
$effect(() => {
  if (isFormListening && stt.lastResult && !isStopping) {
    const newText = stt.lastResult;

    // Skip if this is the same result we already processed (stale from previous session)
    if (newText === lastProcessedResult) {
      return;
    }
    lastProcessedResult = newText;
    spokenText = newText;

    // Reset silence timer on new speech (for browser STT with interim results)
    if (sttAdapter === 'browser-speech') {
      resetSilenceTimer();
    }

    // Check for "done" keyword
    if (checkForDoneKeyword(newText)) {
      // Don't set isStopping here - let stopFormListening() do it after passing the guard
      stopFormListening();
    }
  }
});

// Watch for STT stopping unexpectedly (e.g., browser STT auto-stops after silence)
$effect(() => {
  // If form thinks we're listening but STT has stopped, handle it
  // Don't trigger during startup phase (isStarting) or shutdown phase (isStopping)
  if (isFormListening && !stt.isListening && !isStopping && !isStarting) {
    // Use setTimeout to avoid state update during render
    setTimeout(() => {
      if (isFormListening && !isStopping && !isStarting) {
        stopFormListening();
      }
    }, 0);
  }
});

async function toggleFormListening() {
  if (isFormListening) {
    await stopFormListening();
  } else {
    // Prevent immediate restart after stopping (UI might lag behind state)
    const timeSinceStop = Date.now() - lastStopTime;
    if (lastStopTime > 0 && timeSinceStop < RESTART_COOLDOWN_MS) {
      return;
    }
    await startFormListening();
  }
}

async function startFormListening() {
  if (!isSmrt) return;

  // Set starting flag to prevent premature stop detection
  isStarting = true;

  // STT init / start can reject (model fetch failure, mic-permission denial).
  // Without this guard `isStarting`/`isFormListening` would stay set, the
  // auto-stop $effect (gated on `!isStarting`) would stay suppressed, and the
  // form would wedge in a permanent "listening" state with no surfaced error
  // (C2). On failure: tear down, reset flags, and show the error.
  try {
    // Initialize STT with selected adapter
    if (!stt.isReady || stt.adapterType !== sttAdapter) {
      await stt.initialize({ type: sttAdapter });
    }

    extractError = null;
    spokenText = '';
    // Set to current stale result so the effect skips it, but new results will be processed
    lastProcessedResult = stt.lastResult || '';
    isFormListening = true;
    isStopping = false;
    lastSpeechTime = Date.now();

    // Start silence timer
    resetSilenceTimer();

    // Start audio level monitoring for Whisper (no interim results)
    // Browser STT has interim results so doesn't need this
    if (sttAdapter === 'whisper-wasm') {
      try {
        const levelStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        startAudioLevelMonitoring(levelStream);
      } catch (err) {
        // Mic-permission denial / no device — surface it; the user must see
        // why dictation isn't working (C3).
        extractError =
          err instanceof Error
            ? () =>
                t(L['ui.form.microphone_access_detail'], {
                  message: err.message,
                })
            : () => t(L['ui.localized.form.microphone_access_failed']);
        logger.warn('Form: getUserMedia failed for audio-level monitoring', {
          error: err,
        });
      }
    }

    await stt.start({ continuous: true, interimResults: true });
  } catch (err) {
    // Reset listening state so the form isn't wedged, and stop any monitoring
    // that may have started before the failure.
    isFormListening = false;
    stopAudioLevelMonitoring();
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
    extractError =
      err instanceof Error
        ? err.message
        : () =>
            t(
              L[
                'ui.localized.form.could_not_start_voice_input_check_microphone_permissions'
              ],
            );
    logger.error('Form: failed to start form listening', { error: err });
  } finally {
    // Clear starting flag now that STT is actually listening (or has failed).
    isStarting = false;
  }
}

async function stopFormListening() {
  if (!isFormListening || isStopping) {
    return;
  }
  isStopping = true;
  isStarting = false; // Ensure starting flag is cleared

  // Clear silence timer
  if (silenceTimer) {
    clearTimeout(silenceTimer);
    silenceTimer = null;
  }

  // Stop audio level monitoring
  stopAudioLevelMonitoring();

  // Bind this stop gesture to the registrations present before transcription.
  const targetGenerations = new Map(fieldGenerations);

  // IMPORTANT: Keep isFormListening = true until after stt.stop() completes
  // This allows the $effect to capture any final results
  await stt.stop();

  // Now capture the final result AFTER stop completes
  // stt.stop() waits for transcription to finish in whisper-wasm
  const finalResult = stt.lastResult || '';

  // NOW we can set isFormListening to false
  isFormListening = false;

  // Final extraction on the captured result
  const textToExtract = (finalResult || spokenText || '')
    .replace(/\s*done\.?$/i, '')
    .trim();

  if (textToExtract) {
    isExtracting = true;
    extractError = null;

    try {
      const values = await extractFields(textToExtract);
      await applyExtractedValues(values, targetGenerations);
    } catch (err) {
      extractError =
        err instanceof Error
          ? err.message
          : () => t(L['ui.localized.form.failed_to_extract_fields']);
    } finally {
      isExtracting = false;
      isStopping = false;
    }
  } else {
    isStopping = false;
  }

  // Record stop time to prevent immediate restart
  lastStopTime = Date.now();
}

// Cleanup on destroy
onDestroy(() => {
  if (silenceTimer) {
    clearTimeout(silenceTimer);
  }
  stopAudioLevelMonitoring();
  for (const registration of interactionDisposers.values()) {
    disposeInteraction(registration);
  }
  interactionDisposers.clear();
});

function handleModeToggle() {
  const newMode = app.state.mode === 'smrt' ? 'default' : 'smrt';
  app.setMode(newMode);
}

function handleSubmit(e: Event) {
  // Only prevent default if we have an onsubmit handler
  // This allows native form submission for SvelteKit form actions
  if (onsubmit) {
    e.preventDefault();
    void submitCurrentForm().catch((error) => {
      logger.error('Form submit failed', { error });
    });
  }
  // Otherwise, let native form submission happen (e.g., for SvelteKit use:enhance)
}

export function getFormData(): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [name, field] of fields) {
    data[name] = field.getValue();
  }
  return data;
}

export function getInteractionRegistry(): ControlInteractionRegistry {
  return resolvedInteractionRegistry;
}
</script>

<form
  {...formAttributes}
  bind:this={formElement}
  {id}
  {name}
  class="smrt-form__root {className}"
  data-smrt-form={resolvedFormId}
  onsubmit={handleSubmit}
  {method}
  {action}
  use:applyEnhance={enhance} data-smrt-component="Form"
>
  <!--
    Screen-reader status region (L1 #1420): announces async STT / field-
    extraction state politely, since the visible cues live on a button whose
    label change isn't reliably announced. Visually hidden — the button still
    shows the same state to sighted users.
  -->
  <div class="smrt-form__status" data-smrt-part="status" role="status" aria-live="polite">
    {#if isExtracting}
      {t(M['ui.form.extracting'])}
    {:else if isFormListening}
      {t(M['ui.form.listening_status'])}
    {:else if proposals.announced > 0}
      {t(M[proposals.announced === 1 ? 'ui.form.proposed_one' : 'ui.form.proposed_other'], { count: proposals.announced })}
    {/if}
  </div>

  {#if showModeToggle || showFormListen}
    <div class="smrt-form__controls" data-smrt-part="actions">
      {#if showModeToggle}
        <div class="smrt-form__mode-toggle" data-smrt-part="group">
          <button
            type="button"
            class="smrt-form__mode-btn"
            class:smrt-form__active={!isSmrt}
            onclick={handleModeToggle} data-smrt-part="option"
          >
            {t(L["ui.localized.form.dumb"])}
          </button>
          <button
            type="button"
            class="smrt-form__mode-btn"
            class:smrt-form__active={isSmrt}
            onclick={handleModeToggle} data-smrt-part="option"
          >
            {t(M['ui.form.smrt_wordmark'])}
          </button>
        </div>
      {/if}

      {#if showFormListen && isSmrt}
        <button
          type="button"
          class="smrt-form__listen-btn"
          class:smrt-form__listening={isFormListening}
          class:smrt-form__extracting={isExtracting}
          data-smrt-part="trigger"
          onclick={toggleFormListening}
        >
          {#if isExtracting}
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="smrt-form__spinner"
              data-smrt-part="spinner"
            >
              <circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="12"/>
            </svg>
            {t(L["ui.localized.form.extracting"])}
          {:else if isFormListening}
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="6" y="4" width="4" height="16"/>
              <rect x="14" y="4" width="4" height="16"/>
            </svg>
            {t(M['ui.form.listening_button'])}
          {:else}
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" x2="12" y1="19" y2="22"/>
            </svg>
            {t(M['ui.form.speak_all_fields'])}
          {/if}
        </button>
      {/if}
    </div>
  {/if}

  {#if extractError}
    <div class="smrt-form__extract-error" data-smrt-part="error" role="alert">{typeof extractError === 'function' ? extractError() : extractError}</div>
  {/if}

  <div class="smrt-form__fields" data-smrt-part="body">
    {@render children()}
  </div>
  <StagedControlReview
    registry={resolvedInteractionRegistry}
    formId={resolvedFormId}
    {formElement}
    summary={stagedReview}
  />
</form>

{#if isFormListening && spokenText}
  <div class="smrt-form__spoken-toaster"  data-smrt-component="Form">
    <strong>{t(M['ui.form.you_said'])}</strong> {spokenText}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-form__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4);
  }
  /* Visually-hidden live region (L1 #1420) — announced to screen readers only. */
  .smrt-form__status {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
  .smrt-form__controls {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-4);
    flex-wrap: wrap;
  }
  .smrt-form__mode-toggle {
    display: flex;
    padding: var(--smrt-spacing-1);
  }
  .smrt-form__mode-btn {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
    cursor: pointer;
  }
  .smrt-form__listen-btn {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-3) var(--smrt-spacing-5);
    cursor: pointer;
  }
  .smrt-form__listen-btn:disabled {
    cursor: not-allowed;
  }
  .smrt-form__spoken-toaster {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    padding: var(--smrt-spacing-3) var(--smrt-spacing-6);
    z-index: var(--smrt-z-index-toast, 1500);
  }
  .smrt-form__extract-error {
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
  }
  .smrt-form__fields {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4);
  }
}

@layer smrt.theme {
  /* Visually-hidden live region (L1 #1420) — announced to screen readers only. */
  .smrt-form__status {
    border: 0;
  }
  .smrt-form__mode-toggle {
    background: var(--smrt-color-surface-container-high);
    border-radius: var(--smrt-radius-md);
  }
  .smrt-form__mode-btn {
    border: none;
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    border-radius: var(--smrt-radius-md);
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-medium, 500);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-form__mode-btn:hover {
    color: var(--smrt-color-on-surface);
  }
  .smrt-form__mode-btn.smrt-form__active {
    background: var(--smrt-color-surface);
    color: var(--smrt-color-primary);
    box-shadow: var(--smrt-elevation-1, 0 1px 3px color-mix(in srgb, var(--smrt-color-shadow) 10%, transparent));
  }
  .smrt-form__listen-btn {
    border: 2px solid var(--smrt-color-primary);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-primary);
    border-radius: var(--smrt-radius-md);
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-medium, 500);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-form__listen-btn:hover {
    background: var(--smrt-color-primary-container);
  }
  .smrt-form__listen-btn.smrt-form__listening {
    background: var(--smrt-color-primary);
    border-color: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    animation: pulse-btn 1.5s var(--smrt-easing-standard, ease-in-out) infinite;
  }
  .smrt-form__listen-btn.smrt-form__extracting {
    background: var(--smrt-color-secondary);
    border-color: var(--smrt-color-secondary);
    color: var(--smrt-color-on-secondary);
  }
  @keyframes pulse-btn {
    0%, 100% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--smrt-color-success) 40%, transparent);
    }
    50% {
      box-shadow: 0 0 0 8px transparent;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-form__listen-btn.smrt-form__listening {
      animation: none;
    }
  }
  .smrt-form__spinner {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .smrt-form__spoken-toaster {
    /* 90%-opacity primary. The old `--smrt-color-primary-rgb` channel token
    was never emitted (issue #1431); color-mix derives the alpha from the
    emitted `--smrt-color-primary` token instead. */
    background: color-mix(in srgb, var(--smrt-color-primary) 90%, transparent);
    color: var(--smrt-color-on-primary);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    box-shadow: 0 -2px 12px color-mix(in srgb, var(--smrt-color-shadow) 15%, transparent);
    text-align: center;
    backdrop-filter: blur(8px);
    animation: slideUp 0.2s ease-out;
  }
  .smrt-form__spoken-toaster strong {
    color: var(--smrt-color-on-primary-container);
  }
  @keyframes slideUp {
    from {
      opacity: 0;
      transform: translateY(100%);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  .smrt-form__extract-error {
    background: var(--smrt-color-error-container);
    border: 1px solid var(--smrt-color-error);
    border-radius: var(--smrt-radius-md);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    color: var(--smrt-color-error);
  }
}

</style>
