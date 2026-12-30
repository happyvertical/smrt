import { describe, expect, it } from 'vitest';
import { parseSource } from '../oxc-parser.js';

describe('Issue #6626 — model authoring scanner diagnostics', () => {
  describe('unresolved non-literal @smrt() and @method() expressions', () => {
    it('rejects top-level non-object @smrt(SHARED_CONFIG) arguments instead of silently defaulting to open CRUD', () => {
      const result = parseSource(
        `
        import { SHARED_CONFIG } from './shared.js';
        @smrt(SHARED_CONFIG)
        export class Invoice extends SmrtObject {
          totalMinor: number = 0;
        }
        `,
        'Invoice.ts',
      );

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]?.severity).toBe('error');
      expect(result.errors[0]?.message).toContain('SHARED_CONFIG');
      expect(result.errors[0]?.message).toContain('@smrt()');
    });

    it('rejects top-level function call or conditional @smrt(...) arguments and @method(NON_LITERAL)', () => {
      const result = parseSource(
        `
        @smrt(buildSurfaceConfig())
        export class SecretDoc extends SmrtObject {
          @method(METHOD_POLICY)
          async rotate() {}
        }
        `,
        'SecretDoc.ts',
      );

      expect(result.errors.map((e) => e.message)).toEqual([
        expect.stringContaining('buildSurfaceConfig()'),
        expect.stringContaining('METHOD_POLICY'),
      ]);
      expect(result.errors[1]?.message).toContain('@method()');
    });
  });

  describe('untyped nullable numeric fields', () => {
    it('emits an error for number | null = null without explicit integer/decimal type and nullable: true', () => {
      const result = parseSource(
        `
        @smrt()
        export class RoundModel extends SmrtObject {
          round: number | null = null;

          @field({ type: 'integer' })
          missingNullable: number | null = null;

          @field({ nullable: true })
          missingType: number | null = null;
        }
        `,
        'RoundModel.ts',
      );

      expect(result.errors).toHaveLength(3);
      expect(result.errors.map((e) => e.message)).toEqual([
        expect.stringContaining('RoundModel.round'),
        expect.stringContaining('RoundModel.missingNullable'),
        expect.stringContaining('RoundModel.missingType'),
      ]);
    });

    it('accepts nullable numeric fields with explicit @field({ type: "integer" | "decimal", nullable: true }) or @meta / transient', () => {
      const result = parseSource(
        `
        @smrt()
        export class TypedNullableModel extends SmrtObject {
          @field({ type: 'integer', nullable: true })
          round: number | null = null;

          @field({ type: 'decimal', nullable: true })
          latitude: number | null = null;

          @field({ transient: true })
          cachedScore: number | null = null;

          @meta()
          stiMetric: number | null = null;

          @field({ 'type': 'integer', 'nullable': true })
          quotedKeyCount: number | null = null;
        }

        @smrt()
        export class GenericChildModel extends BaseEntityCollection<Record<string, unknown>> {
          badNullable: number | null = null;
        }

        @smrt()
        export class CustomGenericRepo<T extends SmrtObject> extends SmrtCollection<T> {
          cachedCount: number | null = null;
        }
        `,
        'TypedNullableModel.ts',
      );

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]?.message).toContain(
        'GenericChildModel.badNullable',
      );
    });
  });

  describe('empty-string defaults on @foreignKey and @crossPackageRef', () => {
    it('emits an error when nullable @foreignKey or @crossPackageRef defaults to empty string', () => {
      const result = parseSource(
        `
        @smrt()
        export class BadEvent extends SmrtObject {
          @foreignKey('EventSeries')
          seriesId: string = '';

          @crossPackageRef('@happyvertical/smrt-places:Place')
          placeId = '';
        }
        `,
        'BadEvent.ts',
      );

      expect(result.errors).toHaveLength(2);
      expect(result.errors[0]?.message).toContain('BadEvent.seriesId');
      expect(result.errors[1]?.message).toContain('BadEvent.placeId');
    });

    it('accepts null defaults on nullable references, required references with requiredFor, and explicit idType: "text"', () => {
      const result = parseSource(
        `
        @smrt()
        export class CleanEvent extends SmrtObject {
          @foreignKey('EventSeries', { nullable: true })
          seriesId: string | null = null;

          @crossPackageRef('@happyvertical/smrt-places:Place', { nullable: true })
          placeId: string | null = null;

          @foreignKey('Event', { required: true, requiredFor: 'identity' })
          parentEventId: string = '';

          @crossPackageRef('@example/legacy:ExternalRef', { idType: 'text' })
          externalSlugId: string = '';
        }
        `,
        'CleanEvent.ts',
      );

      expect(result.errors).toEqual([]);
    });
  });
});
