import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import type { ExtractionResult } from './extraction-types.js';
import { answerEveryArgumentInstructions } from './proposal-answers.js';
import type {
  GenerationLimits,
  GenerativeProposalInput,
} from './proposal-contracts.js';
import { createSDKProposalGenerator } from './proposal-sdk.js';
import { validateSuggestions } from './proposal-validation.js';

/** #6660: a grammar that lets an argument be absent lets a model drop one the document states. */
const identity = { provider: 'fixture', model: 'fixture', version: '1' };
const vendorModel = '@fixture/shop:Vendor';
const text = { type: 'string', minLength: 1, maxLength: 80 };
const cents = { type: 'integer', minimum: -1_000_000, maximum: 1_000_000 };
const argsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['vendorId', 'billNumber'],
  properties: {
    vendorId: text,
    newVendor: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: { name: text, phone: text },
    },
    billNumber: text,
    lines: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description'],
        properties: { description: text, amountCents: cents },
      },
    },
    subtotalCents: cents,
    heldUntil: { type: ['string', 'null'] },
    contact: {
      type: 'object',
      additionalProperties: false,
      properties: { email: text, phone: text },
      oneOf: [
        { properties: { email: text }, required: ['email'] },
        { properties: { phone: text }, required: ['phone'] },
      ],
    },
  },
};
const evidence = {
  evidenceId: 'evidence-1',
  partId: 'file',
  parentEvidenceId: null,
  mediaType: 'text/plain',
  contentHash: 'hash',
  segments: [{ text: 'Invoice 12', location: { kind: 'source' } }],
};

function input(
  candidateIds: string[],
  schema: object = argsSchema,
): GenerativeProposalInput {
  return {
    instructions: 'Shared instructions.',
    evidence: [evidence],
    offered: [
      {
        handler: {
          id: 'bill.record',
          version: '1',
          description: 'Records a bill',
          kind: 'operation',
          capability: { effect: 'write', idempotent: true, openWorld: false },
          argsSchema: schema,
          references: { vendorId: { kind: 'candidate', model: vendorModel } },
        },
        candidates: candidateIds.map((id) => ({
          key: `vendor:${id}`,
          id,
          model: vendorModel,
          label: id,
        })),
      },
    ],
  } as unknown as GenerativeProposalInput;
}

const reply = (args: unknown) => ({
  outcome: 'proposals',
  suggestions: [
    {
      handlerId: 'bill.record',
      handlerVersion: '1',
      args,
      evidence: [{ evidenceId: 'evidence-1', location: { kind: 'source' } }],
      alternatives: [],
      missingFields: [],
      explanation: 'A bill.',
    },
  ],
  splits: [],
});
const complete = {
  newVendor: { name: 'Acme', phone: null },
  billNumber: '12',
  lines: [{ description: 'Plate', amountCents: null }],
  subtotalCents: null,
  contact: null,
  vendorId: 'vendor-1',
};

async function generate(
  args: unknown,
  candidateIds = ['vendor-1'],
  setting: {
    answerEveryArgument?: boolean;
    requireCompleteArguments?: boolean;
  } = { answerEveryArgument: true },
  schema: object = argsSchema,
) {
  const sent: { system?: unknown; schema?: Record<string, any> } = {};
  const offered = input(candidateIds, schema);
  const before = structuredClone(offered);
  const generator = createSDKProposalGenerator(
    {
      async chat(messages, options) {
        sent.system = messages[0].content;
        sent.schema = options?.responseSchema as Record<string, any>;
        expect(options?.responseFormat).toMatchObject({
          json_schema: { schema: sent.schema },
        });
        return { content: JSON.stringify(reply(args)), finishReason: 'stop' };
      },
    },
    identity,
    { maxTokens: 100, timeoutMs: 1000, ...setting },
  );
  const { output } = await generator.generate(offered, {
    signal: new AbortController().signal,
    maxOutputBytes: 10_000,
  });
  expect(offered).toEqual(before);
  const accepts = new Ajv({ strict: false }).compile(sent.schema ?? false);
  return {
    output: output as ReturnType<typeof reply>,
    system: sent.system,
    accepts: (value: unknown) => accepts(reply(value)),
    args: sent.schema?.properties.suggestions.items.anyOf[0].properties.args,
    validated: () =>
      validateSuggestions(
        output,
        offered.offered,
        [
          { evidence: { id: 'evidence-1' }, segments: evidence.segments },
        ] as unknown as ExtractionResult[],
        { maxSuggestions: 5 } as GenerationLimits,
        1,
      ).suggestions[0],
  };
}

describe('answering every argument (#6660)', () => {
  it.each([
    {},
    { answerEveryArgument: false },
  ])('is off by default: arguments may be left out and nothing is added (%j)', async (setting) => {
    const run = await generate({ billNumber: '12' }, ['vendor-1'], setting);
    expect(run.system).toBe('Shared instructions.');
    expect(run.accepts({ billNumber: '12' })).toBe(true);
    expect(run.accepts(complete)).toBe(false);
    expect(run.output).toEqual(reply({ billNumber: '12' }));
  });

  it('refuses a reply that drops an argument, at any depth, and takes null for it', async () => {
    const run = await generate(complete);
    expect(run.system).toBe(
      `Shared instructions.${answerEveryArgumentInstructions}`,
    );
    expect(run.accepts(complete)).toBe(true);
    for (const field of Object.keys(complete)) {
      const { [field as keyof typeof complete]: _, ...rest } = complete;
      expect(run.accepts(rest), field).toBe(false);
      expect(run.accepts({ ...rest, [field]: null }), field).toBe(true);
    }
    expect(
      run.accepts({ ...complete, lines: [{ description: 'Plate' }] }),
    ).toBe(false);
    // Required inside its own object: never null.
    expect(
      run.accepts({ ...complete, newVendor: { name: null, phone: null } }),
    ).toBe(false);
  });

  it('asks for a candidate reference last, and allows only null when none is offered', async () => {
    const some = await generate(complete);
    expect(Object.keys(some.args.properties).at(-1)).toBe('vendorId');
    expect(some.accepts({ ...complete, vendorId: 'invented' })).toBe(false);
    const none = await generate({ ...complete, vendorId: null }, []);
    expect(none.accepts({ ...complete, vendorId: null })).toBe(true);
    expect(none.accepts({ ...complete, vendorId: 'invented' })).toBe(false);
  });

  it('hands validation a proposal without the nulls', async () => {
    const run = await generate({ ...complete, heldUntil: null });
    const args = {
      newVendor: { name: 'Acme' },
      billNumber: '12',
      lines: [{ description: 'Plate' }],
      vendorId: 'vendor-1',
      // The handler's own schema takes null here, so it is an answer.
      heldUntil: null,
    };
    expect(run.output).toEqual(reply(args));
    expect(run.validated()).toMatchObject({
      args,
      missingFields: [],
      disposition: 'ready_for_review',
    });
  });

  it('reports a required argument answered null as missing', async () => {
    const run = await generate({ ...complete, vendorId: null });
    expect(run.validated()).toMatchObject({
      missingFields: ['vendorId'],
      disposition: 'needs_review',
    });
  });

  it('leaves alone what may take null, and an object that relates its properties', async () => {
    const run = await generate(complete);
    expect(run.args.required).not.toContain('heldUntil');
    expect(run.args.properties.heldUntil).toEqual({ type: ['string', 'null'] });
    expect(run.accepts({ ...complete, contact: { email: 'a@b.c' } })).toBe(
      true,
    );
  });

  const on = { answerEveryArgument: true };
  const handler = (
    properties: object,
    required: string[] = [],
    more: object = {},
  ) => ({
    type: 'object',
    additionalProperties: false,
    required,
    properties,
    ...more,
  });

  it('lets a required argument that may be null be left out, so it is reported missing', async () => {
    const schema = handler(
      { billNumber: text, heldUntil: { type: ['string', 'null'] } },
      ['billNumber', 'heldUntil'],
    );
    const run = await generate({ billNumber: '12' }, [], on, schema);
    expect(run.accepts({ billNumber: '12' })).toBe(true);
    expect(run.validated().missingFields).toEqual(['heldUntil']);
  });

  it('treats null as no choice for a candidate reference whose schema allows null', async () => {
    const schema = handler({ vendorId: { type: ['string', 'null'] } });
    for (const ids of [['vendor-1'], []]) {
      const run = await generate({ vendorId: null }, ids, on, schema);
      expect(run.accepts({ vendorId: null })).toBe(true);
      expect(run.accepts({})).toBe(false);
      expect(run.accepts({ vendorId: 'invented' })).toBe(false);
      expect(run.validated().args).toEqual({});
    }
  });

  it('reads through references within the handler schema', async () => {
    const schema = handler(
      {
        billNumber: { $ref: '#/$defs/a~1b' },
        party: { $ref: '#/$defs/party' },
        loop: { $ref: '#/$defs/loop' },
      },
      ['billNumber'],
      {
        $defs: {
          'a/b': text,
          party: handler({ name: text, phone: text }, ['name']),
          loop: { $ref: '#/$defs/loop' },
        },
      },
    );
    const args = { billNumber: null, party: { name: 'Acme', phone: null } };
    const run = await generate(args, [], on, schema);
    expect(run.args.required).toEqual(['billNumber', 'party']);
    expect(run.output).toEqual(reply({ party: { name: 'Acme' } }));
  });

  it('keeps a null it cannot decide because a nested resource has its own root', async () => {
    const schema = handler(
      {
        part: {
          $id: 'https://fixture.invalid/part',
          type: 'object',
          properties: { note: { $ref: '#/$defs/note' } },
          $defs: { note: { type: ['string', 'null'] } },
        },
      },
      [],
      { $defs: { note: text } },
    );
    const run = await generate({ part: { note: null } }, [], on, schema);
    expect(run.output).toEqual(reply({ part: { note: null } }));
    expect(run.validated().args).toEqual({ part: { note: null } });
  });

  it('never makes an object with a fixed value impossible to answer', async () => {
    const literal = { status: 'draft' };
    const properties = { status: text, note: text };
    const schema = handler({
      state: handler(properties, ['status'], { const: literal }),
      kind: handler(properties, ['status'], { enum: [literal] }),
    });
    const args = { state: literal, kind: literal };
    const run = await generate(args, [], on, schema);
    expect(run.accepts(args)).toBe(true);
    expect(run.validated().args).toEqual(args);
  });

  it('takes a value, not null, for a required argument when arguments must also be complete', async () => {
    const schema = handler({ billNumber: text, dueOn: text, vendorId: text }, [
      'billNumber',
      'vendorId',
    ]);
    const args = { billNumber: '12', dueOn: null, vendorId: null };
    const both = { ...on, requireCompleteArguments: true };
    const run = await generate(args, ['vendor-1'], both, schema);
    expect(run.accepts(args)).toBe(true);
    expect(run.accepts({ ...args, billNumber: null })).toBe(false);
    expect(run.accepts({ billNumber: '12', vendorId: null })).toBe(false);
    expect(run.validated().missingFields).toEqual(['vendorId']);
  });

  it('passes on an unusable or unoffered reply for validation to refuse', async () => {
    const run = await generate(null);
    expect(run.output).toEqual(reply(null));
    expect(run.validated).toThrow();
  });
});
