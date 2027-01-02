import type { DatabaseInterface } from '@happyvertical/sql';
import type { IntakeItemDTO } from './dto.js';
import type { HandlerContext } from './execution-contracts.js';

/** The open item the reviewer saw before submitting a terminal disposition. */
export type ResolveSnapshot = Pick<
  IntakeItemDTO,
  'analysisRevision' | 'processingState'
>;

export class ResolveSnapshotStaleError extends Error {
  constructor() {
    super('Item changed before resolution');
    this.name = 'ResolveSnapshotStaleError';
  }
}

// Package-internal transaction bridge. Neither symbol is a public package export.
export const discoveryTransaction = Symbol('ingestion.discoveryTransaction');
export const generationSnapshotRead = Symbol(
  'ingestion.generationSnapshotRead',
);
/** Publication that may also store a failed attempt's opt-in capture (#4285). */
export const completeWithFailureCapture = Symbol(
  'ingestion.completeWithFailureCapture',
);
/** Milliseconds left on a live analysis lease, 0 when it is no longer live (#4285). */
export const analysisLeaseRemaining = Symbol(
  'ingestion.analysisLeaseRemaining',
);
/** The read-only list gate the service applies per (item, handler); not public. */
export const listReadGate = Symbol('ingestion.listReadGate');
export type TransactionRunner<T> = (
  work: (db: DatabaseInterface) => Promise<T>,
) => Promise<T>;
export type DiscoveryGate = <T>(
  handlerId: string,
  handlerVersion: string,
  work: (
    context: HandlerContext,
    currentTarget: (model: string, id: string) => Promise<{ revision: string }>,
  ) => Promise<T>,
) => Promise<T>;
