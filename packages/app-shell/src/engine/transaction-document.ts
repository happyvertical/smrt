import type { AppDefinition, FieldDef, FieldType } from './definition.ts';

const KINDS = ['sale', 'order', 'invoice', 'purchase-order'] as const;

export interface TransactionBinding {
  kind: (typeof KINDS)[number];
  model: string;
  header: {
    counterparty?: string;
    date?: string;
    status?: string;
    reference?: string;
    total?: string;
    subtotal?: string;
    tax?: string;
    discount?: string;
    organization?: string;
    organizationAddress?: string;
    counterpartyAddress?: string;
    dueDate?: string;
    terms?: string;
  };
  lines: {
    model: string;
    parentField: string;
    subject: string;
    unit?: string;
    quantity: string;
    unitPrice: string;
    amount?: string;
  };
}

const HEADER_TYPES = {
  counterparty: ['text', 'reference'],
  date: ['date'],
  status: ['text', 'choice'],
  reference: ['text'],
  total: ['money'],
  subtotal: ['money'],
  tax: ['money'],
  discount: ['money'],
  organization: ['text', 'reference'],
  organizationAddress: ['text'],
  counterpartyAddress: ['text'],
  dueDate: ['date'],
  terms: ['text'],
} satisfies Record<keyof TransactionBinding['header'], FieldType[]>;

const LINE_TYPES = {
  parentField: ['reference'],
  subject: ['text', 'choice', 'reference'],
  unit: ['text', 'choice'],
  quantity: ['number', 'integer'],
  unitPrice: ['money'],
  amount: ['money'],
} satisfies Record<
  Exclude<keyof TransactionBinding['lines'], 'model'>,
  FieldType[]
>;

const REQUIRED_LINE_ROLES = ['parentField', 'subject', 'quantity', 'unitPrice'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function ownField(
  def: AppDefinition,
  model: string,
  field: string,
): FieldDef | undefined {
  const fields = Object.hasOwn(def.models, model)
    ? def.models[model]?.fields
    : undefined;
  const entry =
    fields && Object.hasOwn(fields, field) ? fields[field] : undefined;
  return entry && typeof entry === 'object' && !entry.hidden
    ? entry
    : undefined;
}

export const ISSUED_DOCUMENT_STATUS = 'Issued';

export function issuedStatusField(def: AppDefinition, model: string) {
  const binding = def.transactions?.find(
    (item) => item.model === model && isOfficialDocumentBinding(item),
  );
  const name = binding?.header.status;
  if (!name) return;
  const field = ownField(def, model, name);
  if (
    field?.calculated === undefined &&
    (field?.type === 'text' || field?.type === 'choice')
  )
    return name;
}

export function isOfficialDocumentBinding(
  binding: Pick<TransactionBinding, 'kind'>,
) {
  return binding.kind === 'invoice' || binding.kind === 'purchase-order';
}

/** Exact transaction parent roles, including older definitions with sale posting alone. */
export function transactionLineParents(
  def: Pick<AppDefinition, 'transactions' | 'salePosting'>,
  model: string,
) {
  const parents = (def.transactions ?? [])
    .filter((binding) => binding.lines.model === model)
    .map((binding) => ({
      model: binding.model,
      field: binding.lines.parentField,
      status: isOfficialDocumentBinding(binding)
        ? binding.header.status
        : undefined,
    }));
  const posting = def.salePosting;
  if (
    posting?.line.model === model &&
    !parents.some(
      ({ model, field }) =>
        model === posting.sale.model && field === posting.line.sale,
    )
  )
    parents.push({
      model: posting.sale.model,
      field: posting.line.sale,
      status: undefined,
    });
  return parents;
}

export function hasTransactionMutationGuard(def: AppDefinition, model: string) {
  return (
    def.salePosting?.sale.model === model ||
    transactionLineParents(def, model).length > 0 ||
    (def.transactions ?? []).some((binding) => binding.model === model)
  );
}

/** A visible child field that stores the ID of a declared app model. */
export function relatedParentModel(
  def: AppDefinition,
  model: unknown,
  field: unknown,
): string | undefined {
  if (typeof model !== 'string' || typeof field !== 'string') return;
  const fd = ownField(def, model, field);
  if (
    fd?.type === 'reference' &&
    typeof fd.ref === 'string' &&
    Object.hasOwn(def.models, fd.ref)
  )
    return fd.ref;
}

function appModel(def: AppDefinition, name: unknown): name is string {
  return (
    typeof name === 'string' &&
    Object.hasOwn(def.models, name) &&
    isObject(def.models[name]) &&
    isObject(def.models[name].fields) &&
    def.models[name].extends === undefined
  );
}

/** Validates exact semantic roles on one generated header and its line model. */
function bindingProblem(
  def: AppDefinition,
  binding: unknown,
): string | undefined {
  if (
    !isObject(binding) ||
    Object.keys(binding).some(
      (key) => !['kind', 'model', 'header', 'lines'].includes(key),
    ) ||
    !KINDS.some((kind) => kind === binding.kind) ||
    !appModel(def, binding.model) ||
    !isObject(binding.header) ||
    !isObject(binding.lines) ||
    !appModel(def, binding.lines.model) ||
    binding.lines.model === binding.model
  )
    return 'use a transaction kind and distinct generated header and line models';

  const { model: lineModel, ...lineFields } = binding.lines;
  if (REQUIRED_LINE_ROLES.some((role) => !Object.hasOwn(lineFields, role)))
    return 'lines need a parent field, subject, quantity and unit price';

  let money: NonNullable<FieldDef['money']> | undefined;
  for (const [model, fields, types] of [
    [binding.model, binding.header, HEADER_TYPES],
    [lineModel, lineFields, LINE_TYPES],
  ] as const) {
    const mapped = new Set<string>();
    for (const [role, name] of Object.entries(fields)) {
      const typesForRole: Readonly<Record<string, readonly FieldType[]>> =
        types;
      if (!Object.hasOwn(typesForRole, role) || typeof name !== 'string')
        return `invalid role '${role}' on ${model}`;
      const field = ownField(def, model, name);
      if (!field || !typesForRole[role].includes(field.type))
        return `${model}.${name} must be a visible ${typesForRole[role].join(' or ')} field for ${role}`;
      if (mapped.has(name))
        return `${model}.${name} is assigned to more than one role`;
      mapped.add(name);
      if (field.type === 'money') {
        const units = field.money;
        if (
          !units ||
          typeof units.currency !== 'string' ||
          !/^[A-Z]{3}$/.test(units.currency) ||
          !Number.isInteger(units.scale) ||
          units.scale < 0 ||
          units.scale > 6 ||
          (money &&
            (units.currency !== money.currency || units.scale !== money.scale))
        )
          return `${model}.${name} needs explicit currency and decimal places matching the other transaction amounts`;
        money = units;
      }
    }
  }

  if (
    relatedParentModel(def, lineModel, lineFields.parentField) !== binding.model
  )
    return `${lineModel}.${String(lineFields.parentField)} must reference ${binding.model}`;
}

/** Legacy format-1 definitions may omit the transaction contract. */
export function transactionProblem(def: AppDefinition): string | undefined {
  const disabled: unknown = def.transactionViewDisabled;
  if (
    disabled !== undefined &&
    (!Array.isArray(disabled) ||
      disabled.length > Object.keys(def.models).length ||
      disabled.some((name) => !appModel(def, name)) ||
      new Set(disabled).size !== disabled.length)
  )
    return 'transactionViewDisabled must contain distinct generated model names';
  const bindings: unknown = def.transactions;
  if (bindings === undefined) return;
  if (
    !Array.isArray(bindings) ||
    bindings.length > Object.keys(def.models).length
  )
    return 'transactions must be a list with at most one binding per header model';
  const headers = new Set<string>();
  for (const entry of bindings) {
    const problem = bindingProblem(def, entry);
    if (problem) {
      const model =
        isObject(entry) && appModel(def, entry.model) ? entry.model : undefined;
      return model
        ? `transaction view for ${model}: ${problem}`
        : `transaction binding: ${problem}`;
    }
    const { model } = entry as TransactionBinding;
    if (Array.isArray(disabled) && disabled.includes(model))
      return `transaction view for ${model} cannot be both enabled and disabled`;
    if (headers.has(model)) return `duplicate transaction binding for ${model}`;
    headers.add(model);
  }
}

/** Stop carrying the explicit opt-out when the model or its view is replaced. */
export function clearTransactionViewDisabled(
  def: AppDefinition,
  model: string,
): void {
  const remaining = def.transactionViewDisabled?.filter(
    (name) => name !== model,
  );
  if (remaining?.length) def.transactionViewDisabled = remaining;
  else delete def.transactionViewDisabled;
}

/** Carry an exact role through the same migration that renames its column. */
export function renameTransactionField(
  def: AppDefinition,
  model: string,
  from: string,
  to: string,
): void {
  const replace = <Fields extends Record<string, string | undefined>>(
    fields: Fields,
  ) =>
    Object.fromEntries(
      Object.entries(fields).map(([role, field]) => [
        role,
        field === from ? to : field,
      ]),
    ) as Fields;
  for (const binding of def.transactions ?? []) {
    if (binding.model === model) binding.header = replace(binding.header);
    if (binding.lines.model === model) {
      const { model: lineModel, ...fields } = binding.lines;
      binding.lines = { model: lineModel, ...replace(fields) };
    }
  }
}
