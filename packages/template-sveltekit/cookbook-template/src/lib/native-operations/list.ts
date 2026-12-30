import type { M } from '../i18n/cookbook.js';

/** One value in a records list, before it is written in the person's language. */
export type ListCell = {
  text: string;
  amount?: number;
  currency?: string;
  direction?: string;
};

const words: Readonly<
  Record<string, Readonly<Record<string, keyof typeof M>>>
> = {
  state: {
    available: 'cookbook.list.state_available',
    allocated: 'cookbook.list.state_allocated',
    wip: 'cookbook.list.state_wip',
    qc_hold: 'cookbook.list.state_qc_hold',
    damaged: 'cookbook.list.state_damaged',
  },
  reason: {
    'opening-balance': 'cookbook.list.reason_opening',
    receipt: 'cookbook.list.reason_receipt',
    reservation: 'cookbook.list.reason_reservation',
    release: 'cookbook.list.reason_release',
    fulfillment: 'cookbook.list.reason_fulfillment',
    transfer_out: 'cookbook.list.reason_transfer_out',
    transfer_in: 'cookbook.list.reason_transfer_in',
    adjustment: 'cookbook.list.reason_adjustment',
    'stock-count': 'cookbook.list.reason_stock_count',
    'sale-reversal': 'cookbook.list.reason_sale_reversal',
    production_consume: 'cookbook.list.reason_production_consume',
    production_produce: 'cookbook.list.reason_production_produce',
  },
  status: {
    draft: 'cookbook.list.status_draft',
    sent: 'cookbook.list.status_sent',
    accepted: 'cookbook.list.status_accepted',
    declined: 'cookbook.list.status_declined',
    completed: 'cookbook.list.status_completed',
    cancelled: 'cookbook.list.status_cancelled',
  },
};

/** The message for a stored code, or null when it is the business's own word. */
export function listWord(kind: string, code: string): keyof typeof M | null {
  const known = Object.hasOwn(words, kind) ? words[kind] : undefined;
  return known && Object.hasOwn(known, code) ? known[code] : null;
}

/** A stored code nobody translated, made readable: `farm_gate` is "Farm gate". */
export function readableCode(code: string) {
  const text = code.replace(/[_-]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
