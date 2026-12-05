/**
 * Field-policy playground previews (#2048).
 *
 * Registered with the shared playground host via the auto-discovered
 * "packages/STAR/src/svelte/playground.ts" convention (smrt-playground vite
 * plugin).
 */
const loadFieldPolicyForm = () =>
  import('./playground/FieldPolicyFormPreview.svelte');
const loadObjectForm = () => import('./playground/ObjectFormPreview.svelte');

export default {
  packageName: '@happyvertical/smrt-fields',
  displayName: 'Field Policies',
  displayNameKey: 'fields.metadata.playground_displayName_1',
  description:
    'Headless form primitives: FieldPolicyProvider, PolicyField, basic/advanced modes, and manifest-sourced help.',
  descriptionKey: 'fields.metadata.playground_description_2',
  entries: [
    {
      id: 'policy-form',
      title: 'Policy-Driven Form',
      titleKey: 'fields.metadata.playground_title_3',
      description:
        'A hand-written product form adopting PolicyField on a subset of fields — visibility by mode, default prefill, help hints, and the form-level glossary.',
      descriptionKey: 'fields.metadata.playground_description_4',
      loadComponent: loadFieldPolicyForm,
      order: 1,
      tags: ['forms', 'fields', 'policy', 'defaults'],
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'fields.metadata.playground_label_5',
        },
      },
    },
    {
      id: 'object-form',
      title: 'Generated ObjectForm',
      titleKey: 'fields.metadata.playground_title_6',
      description:
        'A reusable create/edit form from generated web fields and resolved policy, including advanced groups and a per-field custom renderer.',
      descriptionKey: 'fields.metadata.playground_description_7',
      loadComponent: loadObjectForm,
      order: 2,
      tags: ['forms', 'fields', 'object-form', 'registry'],
      modes: {
        mock: { label: 'Mock', labelKey: 'fields.metadata.playground_label_8' },
      },
    },
  ],
};
