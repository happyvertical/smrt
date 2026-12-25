/** Internal write capability for reversing a recorded payment; never exported. */

import { PaymentMethod } from './types/index.js';

/** Methods a payment processor or chain must have handled. */
export function isProcessorMethod(method: PaymentMethod): boolean {
  return (
    method === PaymentMethod.CREDIT_CARD || method === PaymentMethod.CRYPTO
  );
}

const writers = new WeakSet<object>();

export async function withPaymentReversalWrite<T>(
  object: object,
  action: () => Promise<T>,
): Promise<T> {
  writers.add(object);
  try {
    return await action();
  } finally {
    writers.delete(object);
  }
}

export function assertPaymentReversalWrite(object: object): void {
  if (!writers.has(object))
    throw new Error(
      'A payment is reversed only through reverseRecordedPayment()',
    );
}
