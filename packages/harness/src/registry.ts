import type {
  ArtifactDescriptor,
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

  has(id: string): boolean {
    return this.entries.has(id);
  }

  getOptional(id: string): T | undefined {
    return this.entries.get(id);
  }

  get(id: string): T {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('Unknown plugin');
    return entry;
  }
}

/** Independent registries keep the orchestrator open to additional job kinds and artifact types. */
export class HarnessRegistry {
  readonly kinds = new Registry<JobKind>();
  readonly workspaces = new Registry<WorkspaceKind>();
  readonly workers = new Registry<Worker>();
  readonly checkers = new Registry<Checker>();
  readonly publishers = new Registry<Publisher>();
  readonly artifactTypes = new Registry<ArtifactDescriptor>();

  resolve(kindId: string) {
    const kind = structuredClone(this.kinds.get(kindId));
    const workspace = this.workspaces.get(kind.workspaceKind);
    if (
      !kind.workers.length ||
      new Set(kind.workers).size !== kind.workers.length
    ) {
      throw new TypeError('A job kind requires distinct workers');
    }
    if (
      kind.workspaceMode !== undefined &&
      kind.workspaceMode !== 'read-only' &&
      kind.workspaceMode !== 'read-write'
    ) {
      throw new TypeError('Invalid workspace mode');
    }
    if (kind.artifactKinds !== undefined) {
      if (
        !Array.isArray(kind.artifactKinds) ||
        kind.artifactKinds.length === 0 ||
        !kind.artifactKinds.every((id) => identifier(id))
      ) {
        throw new TypeError('Invalid job kind artifact kinds');
      }
    }
    const artifactPublishers = new Map<string, Publisher>();
    if (kind.artifactPublishers !== undefined) {
      if (
        !kind.artifactPublishers ||
        typeof kind.artifactPublishers !== 'object' ||
        Array.isArray(kind.artifactPublishers)
      ) {
        throw new TypeError('Invalid artifact publisher map');
      }
      for (const [artifactKind, publisherId] of Object.entries(
        kind.artifactPublishers,
      )) {
        if (!identifier(artifactKind) || !identifier(publisherId)) {
          throw new TypeError('Invalid artifact publisher mapping');
        }
        artifactPublishers.set(artifactKind, this.publishers.get(publisherId));
      }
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
      artifactPublishers,
      artifactTypes: this.artifactTypes,
    };
  }
}
