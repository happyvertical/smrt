import { randomUUID } from 'node:crypto';
import {
  operationFormView,
  parseOperationForm,
  recordValues,
} from '@happyvertical/smrt-svelte/operations/forms';
import { error, fail } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import { scopeModels } from '../../../../../lib/native-operations/profile-models.js';
import { nativeRecordSetupForms } from '../../../../../lib/server/native-recipes.js';
import type { Actions, PageServerLoad } from './$types';

type SetupEvent = Pick<
  Parameters<PageServerLoad>[0],
  'params' | 'fetch' | 'locals' | 'url'
>;
type SetupInput = Record<string, unknown>;

async function setupForm(event: SetupEvent) {
  const owner = await event.fetch('/api/recipes/approval');
  if (!owner.ok) error(owner.status);
  const admitted = nativeRecordSetupForms.find(
    ({ form }) =>
      form.recipeId === event.params.recipe &&
      form.operation === event.params.operation,
  );
  if (!admitted) error(404);
  const { form } = admitted;
  if (!form.record)
    return {
      admitted,
      view: await operationFormView(admitted, async () => []),
      record: null,
    };
  // A change is always opened on the product it changes.
  const id = event.url.searchParams.get('record');
  const product =
    id && id.length <= 200
      ? await host.recipeSurfaces?.modelRecord(
          scopeModels.product,
          id,
          event.locals,
        )
      : null;
  if (!product) error(404);
  const name =
    typeof product.name === 'string' && product.name
      ? product.name
      : String(product.code ?? '');
  return {
    admitted,
    view: await operationFormView(admitted, async () => [
      { id: product.id, label: name },
    ]),
    record: {
      id: product.id,
      name,
      values: recordValues(form, product),
      href: `/m/products/Product?record=${encodeURIComponent(String(product.productId))}`,
    },
  };
}

function postSetup(event: SetupEvent, body: SetupInput) {
  return event.fetch('/api/recipes/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: event.url.origin },
    body: JSON.stringify({
      recipeId: event.params.recipe,
      operation: event.params.operation,
      ...body,
    }),
  });
}

async function setupError(response: Response) {
  const body = await response.json();
  return typeof body.message === 'string' ? body.message : undefined;
}

export const load: PageServerLoad = async (event) => {
  const { view, record } = await setupForm(event);
  const { cookbookApp } = await event.parent();
  if (!cookbookApp?.cookbook.recipes.includes(view.recipeId)) error(404);
  return { view, record, operationId: randomUUID() };
};

export const actions: Actions = {
  preview: async (event) => {
    const { admitted, view } = await setupForm(event);
    const parsed = parseOperationForm(
      admitted,
      view,
      await event.request.formData(),
    );
    const values = parsed.values;
    const operationId = String(parsed.input.operationId ?? randomUUID());
    if (parsed.invalidField)
      return fail(400, {
        values,
        operationId,
        invalidField: parsed.invalidField,
      });
    const response = await postSetup(event, {
      action: 'preview',
      input: parsed.input,
    });
    if (!response.ok)
      return fail(response.status, {
        values,
        operationId,
        message: await setupError(response),
        unavailable: true,
      });
    const preview = (await response.json()) as {
      revision: number;
      digest: string;
      input: SetupInput;
    };
    return {
      values,
      operationId,
      review: {
        revision: preview.revision,
        digest: preview.digest,
        input: JSON.stringify(preview.input),
        fields: view.fields.flatMap(({ name, label, options }) => {
          const value = preview.input[name];
          if (typeof value !== 'string' && typeof value !== 'number') return [];
          return [
            {
              name,
              label,
              value:
                options?.find(({ id }) => id === value)?.label ?? String(value),
            },
          ];
        }),
      },
    };
  },
  approve: async (event) => {
    const { view } = await setupForm(event);
    const form = await event.request.formData();
    const revision = Number(form.get('revision'));
    const digest = form.get('digest');
    let input: SetupInput;
    try {
      input = JSON.parse(String(form.get('input')));
    } catch {
      return fail(400, { reviewAgain: true });
    }
    if (
      !Number.isSafeInteger(revision) ||
      typeof digest !== 'string' ||
      !input ||
      typeof input !== 'object'
    ) {
      return fail(400, { reviewAgain: true });
    }
    const response = await postSetup(event, {
      action: 'approve',
      revision,
      digest,
      input,
    });
    if (!response.ok) {
      const values = Object.fromEntries(
        view.fields.flatMap(({ name }) =>
          typeof input[name] === 'string' ? [[name, input[name]]] : [],
        ),
      );
      return fail(response.status, {
        values,
        operationId:
          typeof input.operationId === 'string' ? input.operationId : undefined,
        message: await setupError(response),
        reviewAgain: true,
      });
    }
    return { success: view.success };
  },
};
