import { nativeEventState } from '../forms/native-event-state.js';

/** One fact the person must see before they allow an action. */
export interface ConfirmGateDetail {
  label: string;
  value: string;
}

/** What `ConfirmGate` asks the person to allow. */
export interface ConfirmGateRequest {
  /** The action as a verb phrase: "Archive project". */
  action: string;
  /** What it acts on, in the person's words. */
  target: string;
  /** Anything else the person must see: an amount, a recipient. */
  details?: readonly ConfirmGateDetail[];
  /** Label of the button that allows the action. */
  confirmLabel: string;
  /** Red button, for a delete or another action that cannot be undone. */
  destructive?: boolean;
  /** Refuses the request, and closes the dialog, when it aborts. */
  signal?: AbortSignal;
}

/** Asks the person. Resolves `true` only when they allowed this request. */
export type ConfirmGateAsk = (request: ConfirmGateRequest) => Promise<boolean>;

/**
 * Whether the person made this click, by pointer or key. A scripted click is
 * not trusted. The second click of a double-click is refused as well: the
 * first one may have been meant for whatever was there before the dialog.
 */
export function isPersonsClick(event: MouseEvent): boolean {
  return nativeEventState(event)?.isTrusted === true && event.detail <= 1;
}

/** The gate whose request is on screen: one per document, however many mount. */
let holder: symbol | undefined;

/** Take the screen for one request; `undefined` while another one holds it. */
export function holdConfirmScreen(): (() => void) | undefined {
  if (holder) return undefined;
  const mine = Symbol('smrt.confirm-gate');
  holder = mine;
  return () => {
    if (holder === mine) holder = undefined;
  };
}
