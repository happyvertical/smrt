import { expect, it } from 'vitest';
import { field, SmrtObject, smrt } from '../index';

@smrt({ tableStrategy: 'sti' })
class NormalizationParent extends SmrtObject {
  @field({ type: 'text', nullable: true })
  parentNote: string | null = 'inherited';

  @field({ type: 'text' })
  kind = 'parent';
  observedKind = '';

  constructor(options: Record<string, unknown> = {}) {
    super(options);
    if (typeof options.kind === 'string') this.kind = options.kind;
    this.observedKind = this.kind;
  }
}

function normalizeAgents(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string' && entry.length)
    : [];
}

@smrt({ tableStrategy: 'sti' })
class NormalizationChild extends NormalizationParent {
  override kind = 'child';

  @field({ type: 'json' })
  agents: string[] = [];

  @field({ type: 'json' })
  settings: Record<string, string> = {};

  @field({ type: 'json' })
  alternate: string[] = [];

  @field({ type: 'json' })
  declare defined: string[];

  @field({ type: 'text' })
  contact = '';

  @field({ type: 'json', nullable: true })
  unhandled: string[] | null = [];

  constructor(options: Record<string, unknown> = {}) {
    // Like a consumer resolving service configuration before super().
    options = { ...options };
    super(options);
    // Exercise define semantics too: an ES2022 field replaces the temporary
    // tracking accessor before any constructor statements run (#6626).
    Object.defineProperty(this, 'defined', {
      value: [],
      writable: true,
      configurable: true,
      enumerable: true,
    });
    if (options.defined !== undefined)
      this.defined = options.defined as string[];
    if (options.agents !== undefined) this.agents = options.agents as string[];
    if (options.settings !== undefined)
      this.settings = options.settings as Record<string, string>;
    if (options.alternate !== undefined)
      this.alternate = options.alternate as string[];
    if (options.contact !== undefined) this.contact = options.contact as string;

    this.defined = normalizeAgents(this.defined);
    this.agents = normalizeAgents(this.agents);
    this.alternate = normalizeAgents(options.alternate);
    this.settings = this.settings ?? {};
    this.contact = typeof this.contact === 'string' ? this.contact : '';
  }

  hasAgent(name: string) {
    return this.agents.includes(name);
  }
}

it('keeps explicit STI normalization to initializer defaults without masking untouched options (#6770)', async () => {
  const input = Object.freeze({
    agents: null,
    defined: null,
    alternate: null,
    settings: null,
    contact: null,
    unhandled: null,
    parentNote: null,
    kind: 'supplied',
    _skipLoad: true,
  });
  const child = new NormalizationChild(input);
  function check() {
    expect(child.agents).toEqual([]);
    expect(child.defined).toEqual([]);
    expect(child.hasAgent('agent')).toBe(false);
    expect(child.settings).toEqual({});
    expect(child.contact).toBe('');
    expect(child.unhandled).toBeNull();
    expect(child.parentNote).toBeNull();
    expect(child.observedKind).toBe('supplied');
    expect(child.kind).toBe('supplied');
    expect(child.alternate).toEqual([]);
  }
  check();
  await child.initialize();
  check();
});

it('keeps filtered values independent of caller arrays and clones unhandled options (#6770)', async () => {
  const agents = Object.freeze(['', 'agent', null]);
  const unhandled = Object.freeze(['raw']);
  const child = new NormalizationChild(
    Object.freeze({ agents, unhandled, _skipLoad: true }),
  );
  function check() {
    expect(child.agents).toEqual(['agent']);
    expect(child.hasAgent('agent')).toBe(true);
    expect(child.unhandled).toEqual(['raw']);
    expect(child.unhandled).not.toBe(unhandled);
    expect(agents).toEqual(['', 'agent', null]);
  }
  check();
  await child.initialize();
  check();
});

it('does not preserve a child initializer over a normalized parent copy (#6770)', async () => {
  @smrt({ tableStrategy: 'sti' })
  class ParentWithTrimming extends SmrtObject {
    @field({ type: 'text' })
    label = 'parent';

    @field({ type: 'text' })
    declare nativeLabel: string;

    constructor(options: Record<string, unknown> = {}) {
      super(options);
      if (typeof options.label === 'string') this.label = options.label;
      this.label = this.label.trim();
      Object.defineProperty(this, 'nativeLabel', {
        value: 'parent',
        configurable: true,
        enumerable: true,
        writable: true,
      });
      if (typeof options.nativeLabel === 'string')
        this.nativeLabel = options.nativeLabel;
      this.nativeLabel = this.nativeLabel.trim();
    }
  }

  @smrt()
  class ChildWithInitializer extends ParentWithTrimming {
    override label = 'child';

    constructor(options: Record<string, unknown> = {}) {
      super(options);
      Object.defineProperty(this, 'nativeLabel', {
        value: 'child',
        configurable: true,
        enumerable: true,
        writable: true,
      });
    }
  }

  @smrt()
  class Grandchild extends ChildWithInitializer {}

  for (const label of [' supplied ', ' child ']) {
    const options = Object.freeze({
      label,
      nativeLabel: label,
      _skipLoad: true,
    });
    for (const Model of [ChildWithInitializer, Grandchild]) {
      const child = new Model(options);
      expect(child.label).toBe(label);
      expect(child.nativeLabel).toBe(label);
      await child.initialize();
      expect(child.label).toBe(label);
      expect(child.nativeLabel).toBe(label);
    }
  }
});
