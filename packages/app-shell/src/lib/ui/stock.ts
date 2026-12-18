import type { Description } from './types.ts';

type StockDescription = Pick<
  Description,
  'models' | 'salePosting' | 'workbookStock'
>;

/** Published imports can still show values saved by the workbook. */
export function hasWorkbookStock(
  description: StockDescription,
  model: string,
): boolean {
  return (
    description.workbookStock === true &&
    description.salePosting?.stock.model === model
  );
}

/** Find a declared whole-stock comparison without inferring from field labels. */
export function liveWorkbookStockField(
  description: StockDescription,
  model: string,
): string | undefined {
  if (!hasWorkbookStock(description, model)) return;
  const onHand = description.salePosting?.stock.onHand;
  const fields = description.models[model].fields;
  return Object.entries(fields).find(([, field]) => {
    const expression = field.calculated;
    if (
      field.hidden ||
      field.type !== 'text' ||
      !expression ||
      !('op' in expression) ||
      expression.op !== 'case' ||
      expression.branches.length !== 2
    )
      return false;
    const [missing, below] = expression.branches;
    const comparison = below.when;
    if (
      !('op' in comparison) ||
      (comparison.op !== 'lt' && comparison.op !== 'lte') ||
      !('col' in comparison.left) ||
      comparison.left.col !== onHand ||
      !('col' in comparison.right)
    )
      return false;
    const threshold = comparison.right.col;
    if (
      threshold === onHand ||
      fields[threshold]?.type !== 'integer' ||
      fields[threshold].hidden ||
      !('value' in missing.then) ||
      missing.then.value !== null ||
      !('value' in below.then) ||
      typeof below.then.value !== 'string' ||
      !('value' in expression.else) ||
      typeof expression.else.value !== 'string'
    )
      return false;
    const guard = missing.when;
    return (
      'op' in guard &&
      guard.op === 'or' &&
      guard.operands.length === 2 &&
      guard.operands.every(
        (test, i) =>
          'op' in test &&
          test.op === 'isNull' &&
          'col' in test.operand &&
          test.operand.col === (i === 0 ? onHand : threshold),
      )
    );
  })?.[0];
}
