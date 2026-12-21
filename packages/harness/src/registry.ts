import type {
  Checker,
  JobKind,
  Publisher,
  Worker,
  WorkspaceKind,
} from './contracts.js';
import { identifier, positiveInteger } from './validation.js';

/** A host-defined registry. Duplicate plugin ids are rejected. */
export class Registry<T extends { id: string }> {
  private readonly entries = new Map<string, T>();

  register(entry: T): this {
    if (!identifier(entry.id) || this.entries.has(entry.id)) {
      throw new TypeError('Invalid or duplicate registry id');
    }
    this.entries.set(entry.id, entry);
    return this;
  }

  get(id: string): T {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('Unknown plugin');
    return entry;
  }
}

/** Independent registries keep the orchestrator open to additional job kinds. */
export class HarnessRegistry {
  readonly kinds = new Registry<JobKind>();
  readonly workspaces = new Registry<WorkspaceKind>();
  readonly workers = new Registry<Worker>();
  readonly checkers = new Registry<Checker>();
  readonly publishers = new Registry<Publisher>();

  resolve(kindId: string) {
    const kind = structuredClone(this.kinds.get(kindId));
    const workspace = this.workspaces.get(kind.workspaceKind);
    if (
      !kind.workers.length ||
      new Set(kind.workers).size !== kind.workers.length
    ) {
      throw new TypeError('A job kind requires distinct workers');
    }
    const { maxSteps, maxRetries, timeoutMs, foremanToolSteps } = kind.limits;
    if (
      !positiveInteger(maxSteps) ||
      !positiveInteger(timeoutMs) ||
      timeoutMs > 2_147_483_647 ||
      !positiveInteger(foremanToolSteps) ||
      !Number.isSafeInteger(maxRetries) ||
      maxRetries < 0
    ) {
      throw new TypeError('Invalid job limits');
    }
    return {
      kind,
      workspace,
      workers: new Map(kind.workers.map((id) => [id, this.workers.get(id)])),
      checker: this.checkers.get(kind.checker),
      publisher: this.publishers.get(kind.publisher),
    };
  }
}
