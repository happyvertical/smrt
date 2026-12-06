import { describe, expect, it } from 'vitest';
import { defaultCollectionName, ManifestAdapter } from '../manifest-adapter.js';
import type { RawFieldDefinition } from '../types.js';

describe('ManifestAdapter', () => {
  const adapter = new ManifestAdapter();

  describe('inferFieldType', () => {
    describe('@field decorator options', () => {
      it('should preserve generic @field options in manifest metadata', () => {
        const field: RawFieldDefinition = {
          name: 'nonce',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: "''",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'field',
              arguments: [
                "{ required: true, unique: true, description: 'Replay nonce', descriptionKey: 'app.nonce.help', labelKey: 'app.nonce.label' }",
              ],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result).toBeDefined();
        expect(result?.type).toBe('text');
        expect(result?.required).toBe(true);
        expect(result?.description).toBe('Replay nonce');
        expect(result?.descriptionKey).toBe('app.nonce.help');
        expect(result?.labelKey).toBe('app.nonce.label');
        expect(result?._meta?.required).toBe(true);
        expect(result?._meta?.unique).toBe(true);
      });

      it('should carry @field({ ui: { widget } }) hints into _meta.ui (#3599)', () => {
        const result = adapter.convertField({
          name: 'notes',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: "''",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'field',
              arguments: ["{ ui: { widget: 'textarea', group: 'details' } }"],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        });

        expect(result?._meta?.ui).toEqual({
          widget: 'textarea',
          group: 'details',
        });
      });

      it('should infer boolean from a bare @field({ default: <boolean> }) (#4295)', () => {
        const bare = (
          args: string,
          extra: Partial<RawFieldDefinition> = {},
        ): RawFieldDefinition => ({
          name: 'archived',
          accessibility: 'public',
          typeAnnotation: null,
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [{ name: 'field', arguments: [args] }],
          isStatic: false,
          readonly: false,
          line: 1,
          ...extra,
        });

        const flag = adapter.convertField(bare('{ default: false }'));
        expect(flag?.type).toBe('boolean');
        expect(flag?.default).toBe(false);
        expect(flag?.required).toBe(false);
        expect(
          adapter.convertField(bare('{ required: true, default: true }'))
            ?.required,
        ).toBe(true);
        // Only a boolean default is type evidence; others keep the text default.
        expect(adapter.convertField(bare("{ default: 'no' }"))?.type).toBe(
          'text',
        );
        expect(adapter.convertField(bare('{ default: 0 }'))?.type).toBe('text');
        // An annotation still wins over the decorator default.
        expect(
          adapter.convertField(
            bare('{ default: false }', { typeAnnotation: 'string' }),
          )?.type,
        ).toBe('text');
      });

      it('should let nullable override required in @field options', () => {
        const field: RawFieldDefinition = {
          name: 'optionalName',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'field',
              arguments: ['{ required: true, nullable: true }'],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result).toBeDefined();
        expect(result?.required).toBe(false);
        expect(result?._meta?.nullable).toBe(true);
      });
    });

    describe('@foreignKey decorator - Issue #846', () => {
      it.each([
        ['foreignKey', 'Organization'],
        ['crossPackageRef', "'@example/accounts:Organization'"],
      ])('preserves subtype validation and items role for %s', (name, target) => {
        const field: RawFieldDefinition = {
          name: 'organizationId',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: "''",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name,
              arguments: [target, "{ validateSubtype: true, role: 'items' }"],
            },
          ],
        };
        expect(adapter.inferFieldType(field)._meta).toMatchObject({
          validateSubtype: true,
          role: 'items',
        });
      });

      it('should respect TypeScript optional marker (?) for @foreignKey fields', () => {
        // Create a field with @foreignKey decorator and optional marker
        const field: RawFieldDefinition = {
          name: 'organizationId',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: null,
          optional: true, // TypeScript optional marker (?)
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'foreignKey',
              arguments: ['Organization'],
            },
          ],
        };

        const result = adapter.inferFieldType(field);

        expect(result.type).toBe('foreignKey');
        expect(result.related).toBe('Organization');
        expect(result.required).toBe(false); // Should respect optional marker
      });

      it('should make @foreignKey fields required when no optional marker', () => {
        const field: RawFieldDefinition = {
          name: 'organizationId',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: null,
          optional: false, // No optional marker
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'foreignKey',
              arguments: ['Organization'],
            },
          ],
        };

        const result = adapter.inferFieldType(field);

        expect(result.type).toBe('foreignKey');
        expect(result.required).toBe(true);
      });

      it('should make @foreignKey fields optional when they have a default value', () => {
        const field: RawFieldDefinition = {
          name: 'organizationId',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: "'default-org-id'", // Has default value
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'foreignKey',
              arguments: ['Organization'],
            },
          ],
        };

        const result = adapter.inferFieldType(field);

        expect(result.type).toBe('foreignKey');
        expect(result.required).toBe(false); // Should be optional due to default value
      });

      it('should let @foreignKey options override initializer-based requiredness', () => {
        const field: RawFieldDefinition = {
          name: 'assetId',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: "''",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'foreignKey',
              arguments: ['Asset', '{ required: true }'],
            },
          ],
        };

        const result = adapter.inferFieldType(field);

        expect(result.type).toBe('foreignKey');
        expect(result.related).toBe('Asset');
        expect(result.required).toBe(true);
        expect(result._meta?.required).toBe(true);
      });
    });

    describe('@foreignKey forward-reference thunks - Issue #2379', () => {
      const thunkField = (
        decoratorName: string,
        target: string,
      ): RawFieldDefinition => ({
        name: 'socialPostId',
        accessibility: 'public',
        typeAnnotation: 'string',
        initializer: 'null',
        optional: false,
        hasDecimalPoint: false,
        numericValue: null,
        decorators: [{ name: decoratorName, arguments: [target] }],
      });

      it('resolves `() => Target` to the target class name', () => {
        const result = adapter.inferFieldType(
          thunkField('foreignKey', '() => SocialPost'),
        );

        expect(result.type).toBe('foreignKey');
        // Previously stored the raw "() => SocialPost" source, which resolves
        // to no class and yields a garbage FK table name.
        expect(result.related).toBe('SocialPost');
      });

      it('resolves a compact `()=>Target` thunk', () => {
        const result = adapter.inferFieldType(
          thunkField('foreignKey', '()=>SocialPost'),
        );

        expect(result.related).toBe('SocialPost');
      });

      it('resolves a block-bodied `() => { return Target; }` thunk', () => {
        expect(
          adapter.inferFieldType(
            thunkField('foreignKey', '() => { return SocialPost; }'),
          ).related,
        ).toBe('SocialPost');
      });

      it('rejects a parameterised arrow', () => {
        expect(
          adapter.inferFieldType(thunkField('foreignKey', '(x) => SocialPost'))
            .related,
        ).toBeUndefined();
      });

      it('preserves plain and quoted class references', () => {
        expect(
          adapter.inferFieldType(thunkField('foreignKey', 'SocialPost'))
            .related,
        ).toBe('SocialPost');
        expect(
          adapter.inferFieldType(thunkField('foreignKey', "'SocialPost'"))
            .related,
        ).toBe('SocialPost');
      });

      it('preserves the dotted `Target.column` reference form', () => {
        expect(
          adapter.inferFieldType(thunkField('foreignKey', 'SocialPost.id'))
            .related,
        ).toBe('SocialPost.id');
        expect(
          adapter.inferFieldType(
            thunkField('foreignKey', '() => SocialPost.id'),
          ).related,
        ).toBe('SocialPost.id');
      });

      it('passes an explicit string target through verbatim', () => {
        // Matches the runtime decorator, which accepts any non-empty name.
        expect(
          adapter.inferFieldType(
            thunkField(
              'foreignKey',
              "'@happyvertical/smrt-video:VideoContent'",
            ),
          ).related,
        ).toBe('@happyvertical/smrt-video:VideoContent');
      });

      it('rejects an unresolvable target instead of writing it through', () => {
        const result = adapter.inferFieldType(
          thunkField('foreignKey', 'resolveTarget()'),
        );

        expect(result.type).toBe('foreignKey');
        expect(result.related).toBeUndefined();
      });

      it('rejects an empty string target', () => {
        expect(
          adapter.inferFieldType(thunkField('foreignKey', "'  '")).related,
        ).toBeUndefined();
      });

      it('resolves thunks for @oneToMany and @manyToMany', () => {
        expect(
          adapter.inferFieldType(thunkField('oneToMany', '() => SocialPost'))
            .related,
        ).toBe('SocialPost');
        expect(
          adapter.inferFieldType(thunkField('manyToMany', '() => SocialPost'))
            .related,
        ).toBe('SocialPost');
      });
    });

    describe('@tenantId decorator', () => {
      it('should mark tenant ID fields as UUID tenant references', () => {
        const field: RawFieldDefinition = {
          name: 'tenantId',
          accessibility: 'public',
          typeAnnotation: 'string',
          initializer: null,
          optional: true,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'tenantId',
              arguments: [''],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result).toMatchObject({
          type: 'text',
          required: true,
          _meta: {
            sqlType: 'UUID',
            // smrt's tenant filter needs it: the manifest says so (#4932).
            requiredFor: 'tenant-scope',
            __tenancy: {
              isTenantIdField: true,
              autoFilter: true,
              required: true,
              autoPopulate: true,
              nullable: false,
            },
          },
        });
      });

      it('gives no reason to a tenant ID that is not required', () => {
        const field: RawFieldDefinition = {
          name: 'tenantId',
          accessibility: 'public',
          typeAnnotation: 'string | null',
          initializer: 'null',
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [{ name: 'tenantId', arguments: ['{ nullable: true }'] }],
          isStatic: false,
          readonly: false,
          line: 1,
        };
        expect(adapter.convertField(field)?._meta?.requiredFor).toBeUndefined();
      });

      it('should preserve nullable tenant ID decorator options', () => {
        const field: RawFieldDefinition = {
          name: 'tenantId',
          accessibility: 'public',
          typeAnnotation: 'string | null',
          initializer: 'null',
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'tenantId',
              arguments: ['{ nullable: true, autoPopulate: false }'],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result).toMatchObject({
          type: 'text',
          required: false,
          _meta: {
            sqlType: 'UUID',
            nullable: true,
            autoPopulate: false,
            __tenancy: {
              isTenantIdField: true,
              autoFilter: true,
              required: false,
              autoPopulate: false,
              nullable: true,
            },
          },
        });
      });
    });

    describe('report field decorators', () => {
      it('preserves aggregate metadata on converted fields', () => {
        const field: RawFieldDefinition = {
          name: 'revenue',
          accessibility: 'public',
          typeAnnotation: 'number',
          initializer: '0.0',
          optional: false,
          hasDecimalPoint: true,
          numericValue: 0,
          decorators: [
            {
              name: 'sum',
              arguments: ["'totalAmount'"],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result).toBeDefined();
        expect(result?.type).toBe('decimal');
        expect(result?._meta?.__report).toEqual({
          kind: 'aggregate',
          fn: 'sum',
          column: 'totalAmount',
        });
      });

      it('preserves time bucket metadata on converted fields', () => {
        const field: RawFieldDefinition = {
          name: 'issuedMonth',
          accessibility: 'public',
          typeAnnotation: 'Date',
          initializer: 'new Date()',
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'month',
              arguments: ["'issuedAt'"],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result).toBeDefined();
        expect(result?.type).toBe('datetime');
        expect(result?._meta?.__report).toEqual({
          kind: 'bucket',
          unit: 'month',
          sourceColumn: 'issuedAt',
        });
      });

      it('parses distinct count metadata', () => {
        const field: RawFieldDefinition = {
          name: 'customerCount',
          accessibility: 'public',
          typeAnnotation: 'number',
          initializer: '0',
          optional: false,
          hasDecimalPoint: false,
          numericValue: 0,
          decorators: [
            {
              name: 'count',
              arguments: ["'customerId'", '{ distinct: true }'],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.convertField(field);

        expect(result?._meta?.__report).toEqual({
          kind: 'aggregate',
          fn: 'count',
          column: 'customerId',
          distinct: true,
        });
      });

      const reportField = (name: string, decorator: string, args: string[]) =>
        ({
          name,
          accessibility: 'public',
          typeAnnotation: 'number',
          initializer: '0',
          optional: false,
          hasDecimalPoint: false,
          numericValue: 0,
          decorators: [{ name: decorator, arguments: args }],
          isStatic: false,
          readonly: false,
          line: 1,
        }) as RawFieldDefinition;

      it('parses a filtered count as literal expression nodes', () => {
        const result = adapter.convertField(
          reportField('halted', 'count', [
            "{ filter: { op: 'eq', left: { col: 'halted' }, right: { value: true } } }",
          ]),
        );

        expect(result?._meta?.__report).toEqual({
          kind: 'aggregate',
          fn: 'count',
          filter: { op: 'eq', left: { col: 'halted' }, right: { value: true } },
        });
      });

      it('parses an aggregate over a row expression and a joined column', () => {
        const expr =
          "{ op: 'secondsBetween', later: { col: 'claimedAt' }, earlier: { col: 'createdAt' } }";
        const avg = adapter.convertField(
          reportField('response', 'avg', [`{ expr: ${expr} }`]),
        );
        expect(avg?._meta?.__report).toEqual({
          kind: 'aggregate',
          fn: 'avg',
          expr: {
            op: 'secondsBetween',
            later: { col: 'claimedAt' },
            earlier: { col: 'createdAt' },
          },
        });

        const joined = adapter.convertField(
          reportField('estimate', 'max', ["'wo.estimatedHours'"]),
        );
        expect(joined?._meta?.__report).toEqual({
          kind: 'aggregate',
          fn: 'max',
          column: 'wo.estimatedHours',
        });
      });

      it('parses a group key computed from a row expression', () => {
        const result = adapter.convertField(
          reportField('overdue', 'groupBy', [
            "{ expr: { op: 'gt', left: { col: 'dueAt' }, right: { col: 'doneAt' } } }",
          ]),
        );

        expect(result?._meta?.__report).toEqual({
          kind: 'group',
          expr: { op: 'gt', left: { col: 'dueAt' }, right: { col: 'doneAt' } },
        });
      });
    });

    describe('negative numeric defaults (0 vs 0.0 heuristic)', () => {
      // Regression for the negative-initializer gap: the oxc extractor must
      // unwrap `UnaryExpression('-')` so `numericValue`/`hasDecimalPoint` are
      // populated for negatives. These assert the downstream inference the
      // populated fields drive.
      it('infers decimal with the negative default for `price: number = -1.5`', () => {
        const field: RawFieldDefinition = {
          name: 'price',
          accessibility: 'public',
          typeAnnotation: 'number',
          initializer: '-1.5',
          optional: false,
          hasDecimalPoint: true,
          numericValue: -1.5,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.inferFieldType(field);
        expect(result.type).toBe('decimal');
        expect(result.defaultValue).toBe(-1.5);
      });

      it('infers integer with the negative default for `count: number = -5`', () => {
        const field: RawFieldDefinition = {
          name: 'count',
          accessibility: 'public',
          typeAnnotation: 'number',
          initializer: '-5',
          optional: false,
          hasDecimalPoint: false,
          numericValue: -5,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.inferFieldType(field);
        expect(result.type).toBe('integer');
        expect(result.defaultValue).toBe(-5);
      });

      it('infers integer (not text) for unannotated `balance = -100`', () => {
        const field: RawFieldDefinition = {
          name: 'balance',
          accessibility: 'public',
          typeAnnotation: null,
          initializer: '-100',
          optional: false,
          hasDecimalPoint: false,
          numericValue: -100,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const result = adapter.inferFieldType(field);
        expect(result.type).toBe('integer');
        expect(result.defaultValue).toBe(-100);
        expect(result.source).toBe('heuristic');
      });
    });

    describe('string literal union types', () => {
      it('should infer text for inline string literal union', () => {
        const field: RawFieldDefinition = {
          name: 'status',
          accessibility: 'public',
          typeAnnotation: "'pending' | 'ready' | 'archived'",
          initializer: "'pending'",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        // Need to call toManifest first to set typeAliases (even empty)
        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('text');
        expect(result.defaultValue).toBe('pending');
        expect(result.source).toBe('annotation');
      });

      it('should infer integer for number literal union', () => {
        const field: RawFieldDefinition = {
          name: 'priority',
          accessibility: 'public',
          typeAnnotation: '1 | 2 | 3',
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('integer');
        expect(result.source).toBe('annotation');
      });

      it('should resolve type alias to underlying literal union', () => {
        const field: RawFieldDefinition = {
          name: 'status',
          accessibility: 'public',
          typeAnnotation: 'PerformerStatus',
          initializer: "'pending'",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], {
          typeAliases: { PerformerStatus: "'pending' | 'ready'" },
        });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('text');
        expect(result.defaultValue).toBe('pending');
      });

      it('should resolve type alias to primitive type', () => {
        const field: RawFieldDefinition = {
          name: 'label',
          accessibility: 'public',
          typeAnnotation: 'DisplayName',
          initializer: "''",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], {
          typeAliases: { DisplayName: 'string' },
        });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('text');
      });

      it('should treat string unions with null and undefined as optional text', () => {
        const field: RawFieldDefinition = {
          name: 'tenantId',
          accessibility: 'public',
          typeAnnotation: 'string | null | undefined',
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('text');
        expect(result.required).toBe(false);
        expect(result.source).toBe('annotation');
      });

      it('should not guess text from unresolved enum-member initializers', () => {
        const field: RawFieldDefinition = {
          name: 'status',
          accessibility: 'public',
          typeAnnotation: 'UserStatus',
          initializer: 'UserStatus.ACTIVE',
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('json');
        expect(result.required).toBe(false);
        expect(result.source).toBe('default');
      });

      it('should let @field({ type: text }) override unresolved enum-member initializers', () => {
        const field: RawFieldDefinition = {
          name: 'status',
          accessibility: 'public',
          typeAnnotation: 'UserStatus',
          initializer: 'UserStatus.ACTIVE',
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'field',
              arguments: ["{ type: 'text' }"],
            },
          ],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.convertField(field);
        expect(result?.type).toBe('text');
        expect(result?.required).toBe(false);
      });

      it('should use string initializer heuristic as fallback', () => {
        const field: RawFieldDefinition = {
          name: 'status',
          accessibility: 'public',
          typeAnnotation: 'UnknownType',
          initializer: "'pending'",
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        // No type aliases — UnknownType won't resolve
        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('text');
        expect(result.defaultValue).toBe('pending');
        expect(result.source).toBe('heuristic');
      });

      it('should still default to json for non-string complex types', () => {
        const field: RawFieldDefinition = {
          name: 'config',
          accessibility: 'public',
          typeAnnotation: 'SomeInterface',
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapterWithAliases = new ManifestAdapter();
        adapterWithAliases.toManifest([], { typeAliases: {} });

        const result = adapterWithAliases.inferFieldType(field);
        expect(result.type).toBe('json');
      });

      it('should infer json for inline object type literal (TSTypeLiteral)', () => {
        const field: RawFieldDefinition = {
          name: 'regexPatterns',
          accessibility: 'public',
          typeAnnotation: 'object',
          initializer: '{}',
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [],
          isStatic: false,
          readonly: false,
          line: 1,
        };

        const adapter = new ManifestAdapter();
        adapter.toManifest([], { typeAliases: {} });

        const result = adapter.inferFieldType(field);
        expect(result.type).toBe('json');
        expect(result.required).toBe(false);
      });
    });

    describe('@oneToMany and @manyToMany decorators', () => {
      it('should always set @oneToMany fields as not required', () => {
        const field: RawFieldDefinition = {
          name: 'items',
          accessibility: 'public',
          typeAnnotation: 'OrderItem[]',
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'oneToMany',
              arguments: ['OrderItem'],
            },
          ],
        };

        const result = adapter.inferFieldType(field);

        expect(result.type).toBe('oneToMany');
        expect(result.required).toBe(false);
      });

      it('should always set @manyToMany fields as not required', () => {
        const field: RawFieldDefinition = {
          name: 'tags',
          accessibility: 'public',
          typeAnnotation: 'Tag[]',
          initializer: null,
          optional: false,
          hasDecimalPoint: false,
          numericValue: null,
          decorators: [
            {
              name: 'manyToMany',
              arguments: ['Tag'],
            },
          ],
        };

        const result = adapter.inferFieldType(field);

        expect(result.type).toBe('manyToMany');
        expect(result.required).toBe(false);
      });
    });
  });
});

describe('defaultCollectionName', () => {
  it('lowercases and pluralizes the class name, as the adapter does', () => {
    expect(defaultCollectionName('ProductionOrder')).toBe('productionorders');
    expect(defaultCollectionName('City')).toBe('cities');
    expect(defaultCollectionName('Day')).toBe('days');
    expect(defaultCollectionName('Address')).toBe('addresses');
    expect(defaultCollectionName('Batch')).toBe('batches');
  });
});
