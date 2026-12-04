import { describe, expect, it } from 'vitest';
import { createLocalizedReducer } from '../lib/assistant/reducer.js';
import { createLocalizedApprovals } from '../lib/ui/approvals.js';
import { createLocalizedChanges } from '../lib/ui/changes.js';
import { createLocalizedCommandSummary } from '../lib/ui/command-summary.js';
import { createLocalizedPublish } from '../lib/ui/publish.js';
import { createLocalizedReports } from '../lib/ui/reports.js';
import type { ApprovalView, PublishPreview } from '../lib/ui/types.js';
import { card, changes } from '../test/changes-fixtures.js';
import { description, preview } from '../test/draft-fixtures.js';
import { report } from '../test/report-fixtures.js';
import { messageCatalog } from './catalog.js';

const RAW = 'Host {name} $19 app_shell.page.approved';
const tFor = (locale: string) => {
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
  return (key: string, vars: Record<string, unknown> = {}) =>
    (messages[key] ?? key).replace(/\{([^{}]+)\}/g, (token, name) =>
      Object.hasOwn(vars, name) ? String(vars[name]) : token,
    );
};
const empty = (): PublishPreview => ({
  ...structuredClone(preview),
  methods: [],
  archives: { values: 0, tables: 0 },
  versions: [],
  modelLabels: { Order: RAW, Customer: RAW },
  fields: {
    Order: {
      total: { type: 'integer', label: RAW, calculated: { value: RAW } },
    },
  },
  definition: {
    modelsAdded: [],
    modelsRemoved: [],
    recipesAdded: [],
    recipesRemoved: [],
    models: {},
  },
});
const approval = (
  action: ApprovalView['action'],
  data: object,
): ApprovalView => ({
  id: 'a',
  status: 'pending',
  summary: RAW,
  humanSummary: RAW,
  preview: data,
  action,
  requestedBy: '',
  decidedBy: '',
  decidedAt: '',
  result: null,
  createdAt: '2026-11-10T00:00:00Z',
});

for (const locale of ['en', 'es'])
  describe(`round2 ${locale}`, () => {
    const t = tFor(locale),
      es = locale === 'es';
    const approvals = createLocalizedApprovals(t, locale),
      publish = createLocalizedPublish(t, locale),
      reports = createLocalizedReports(t, locale);
    it.each([
      'Change your app',
      'Cambiar tu aplicación',
      'Checked history',
      'Ran report: 2 rows',
      RAW,
      '  raw {blank} $0  ',
    ])('F-A preserves unrecognized successful step bytes: %s', (raw) => {
      const h = createLocalizedReducer(t, locale);
      const state = {
        ...h.initialState,
        items: [
          { kind: 'user' as const, id: 'u', text: RAW },
          {
            kind: 'tool' as const,
            id: 't:x',
            name: 'app_history',
            state: 'ok' as const,
            summary: raw,
          },
        ],
      };
      const stored = JSON.stringify(state);
      const steps = h.groupTurns(state).find((x) => x.kind === 'steps');
      expect(steps?.kind === 'steps' && steps.rows[0].label).toBe(raw);
      expect(steps?.kind === 'steps' && steps.line).toContain(raw.trim());
      expect(JSON.stringify(state)).toBe(stored);
    });
    it('F-A distinguishes parse provenance without using translated fallback equality and preserves legacy wrapper', () => {
      const h = createLocalizedCommandSummary(t, locale);
      for (const raw of ['Change your app', 'Cambiar tu aplicación', RAW])
        expect(h.parseVersionSummary(raw)).toEqual({
          kind: 'unrecognized',
          raw,
        });
      for (const absent of [null, undefined, ''])
        expect(h.parseVersionSummary(absent)).toEqual({ kind: 'absent' });
      const raw = 'define Order';
      const definition = { models: { Order: { label: RAW, fields: {} } } };
      expect(h.parseVersionSummary(raw, definition, definition)).toEqual({
        kind: 'recognized',
        summary: h.versionSummary(raw, definition, definition),
      });
      expect(h.versionSummary(RAW)).toBe(
        es ? 'Cambiar tu aplicación' : 'Change your app',
      );
      expect(
        h.versionSummary('undo: define Order', definition, definition),
      ).toContain(RAW);
    });
    it('B01 translates the complete newly calculated expression context and leaves formula/labels literal', () => {
      const value = approval(
        {
          kind: 'command',
          command: {
            type: 'setCalculation',
            model: 'Order',
            field: 'total',
            calculated: { value: RAW },
          },
        },
        {
          modelLabel: RAW,
          fieldLabel: RAW,
          from: null,
          to: { value: RAW },
          fields: {},
          rows: 1,
        },
      );
      const before = JSON.stringify(value);
      const line = approvals.describeApproval(value).lines[0];
      expect(line).toBe(
        `${es ? 'Calcula' : 'Calculates'} ${RAW} ${es ? 'en' : 'in'} ${RAW} ${es ? 'como' : 'as'} ${RAW}.`,
      );
      expect(JSON.stringify(value)).toBe(before);
    });
    it.each([
      true,
      false,
    ])('B02 translates record-delete target with named record=%s', (named) => {
      const data = { modelLabel: RAW, ...(named ? { recordLabel: RAW } : {}) };
      const line = approvals.describeApproval(
        approval({ kind: 'record-delete', model: 'Order', id: 'r1' }, data),
      ).lines[0];
      expect(line).toContain(
        named
          ? `“${RAW}” ${es ? 'en' : 'in'} ${RAW}`
          : `${es ? 'un registro en' : 'one record in'} ${RAW}`,
      );
    });
    it.each([
      true,
      false,
    ])('B03 translates optional tool model connector delete=%s', (del) => {
      const action = {
        kind: 'tool' as const,
        name: del ? 'order_delete' : 'order_notify',
        args: { raw: RAW },
      };
      const value = approval(action, {
        modelLabel: RAW,
        recordLabel: RAW,
        methodLabel: RAW,
      });
      const before = JSON.stringify(value);
      expect(approvals.describeApproval(value).lines[0]).toContain(
        `${del ? `“${RAW}”` : RAW} ${es ? 'en' : 'in'} ${RAW}`,
      );
      expect(
        approvals.describeApproval(
          approval(action, { recordLabel: RAW, methodLabel: RAW }),
        ).lines[0],
      ).not.toContain(` ${es ? 'en' : 'in'} `);
      expect(JSON.stringify(value)).toBe(before);
    });
    it('B04 translates REST DELETE model context and preserves nondelete request/payload', () => {
      const value = approval(
        {
          kind: 'rest',
          method: 'DELETE',
          url: '/api/orders/raw',
          body: '{"name":"$raw {x}"}',
        },
        { modelLabel: RAW, recordLabel: RAW },
      );
      const before = JSON.stringify(value);
      expect(approvals.describeApproval(value).lines[0]).toContain(
        `“${RAW}” ${es ? 'en' : 'in'} ${RAW}`,
      );
      expect(
        approvals.describeApproval(
          approval(
            { kind: 'rest', method: 'POST', url: '/api/raw', body: RAW },
            {},
          ),
        ).lines[0],
      ).toBe(
        es
          ? 'Ejecuta la solicitud seleccionada.'
          : 'Runs the selected request.',
      );
      expect(JSON.stringify(value)).toBe(before);
    });
    it('B05 translates rename-to without interpreting raw names', () => {
      const p = empty();
      p.fieldRenames = [
        {
          model: 'Order',
          from: 'old',
          to: 'new',
          fromLabel: RAW,
          toLabel: RAW + ' new',
        },
      ];
      expect(publish.publishLines(p).join('\n')).toContain(
        `${RAW} ${es ? 'a' : 'to'} ${RAW} new ${es ? 'en' : 'in'} ${RAW}`,
      );
    });
    it('B06 translates an added calculated field clause without changing expression', () => {
      const p = empty();
      p.definition.modelsAdded = ['Order'];
      const before = JSON.stringify(p);
      expect(publish.publishCalculations(p)[0]).toBe(
        `${es ? 'Añadir campo' : 'Add field'} ${RAW} ${es ? 'en' : 'in'} ${RAW}: ${es ? 'calculado como' : 'calculated as'} ${RAW}.`,
      );
      expect(JSON.stringify(p)).toBe(before);
    });
    it('B07 joins multiple quiet stock changes with the active locale disjunction', () => {
      const p = empty();
      p.definition.modelsAdded = ['Order'];
      expect(publish.publishQuietLine(p)).toBe(
        es
          ? 'Nada quitado, cambiado o archivado.'
          : 'Nothing removed, changed or archived.',
      );
    });
    it.each([
      0, 1, 2,
    ])('B08 localizes record/reference counts=%s without changing data-step counts', (count) => {
      const p = empty();
      p.versions = [
        {
          version: 1,
          summary: RAW,
          statements: [],
          steps: [],
          dataSteps: [
            {
              op: 'mergeRecords',
              model: 'Order',
              counts: { removed: count, references: { Customer: count } },
            },
          ],
        },
      ];
      const before = JSON.stringify(p);
      expect(publish.publishLines(p).join('\n')).toContain(
        es
          ? `Combinar ${count} ${count === 1 ? 'registro' : 'registros'} en ${RAW}; referencias redirigidas (${count} ${count === 1 ? 'referencia' : 'referencias'} en ${RAW}).`
          : `Merge ${count} ${count === 1 ? 'record' : 'records'} in ${RAW}; references repointed (${count} ${count === 1 ? 'reference' : 'references'} in ${RAW}).`,
      );
      expect(JSON.stringify(p)).toBe(before);
    });
    it('B09/B10/B11 localize measure, dimension/bucket and condition grammar, preserving raw report data', () => {
      const r = {
        ...report,
        spec: {
          ...report.spec,
          source: 'Order',
          measures: [{ fn: 'sum' as const, field: 'total', as: 'sum' }],
          dimensions: [
            { field: 'total', as: 'dimension', bucket: 'month' as const },
          ],
          filters: [{ field: 'total', op: 'eq' as const, value: RAW }],
        },
      };
      const models = {
        Order: {
          ...description().models.Customer,
          label: RAW,
          fields: { total: { type: 'text' as const, label: RAW } },
        },
      };
      const before = JSON.stringify({ r, models });
      const line = reports.reportWords(r, models);
      expect(line).toContain(
        `${es ? 'Suma de' : 'Sum of'} ${RAW} ${es ? 'de' : 'from'} ${RAW}`,
      );
      expect(line).toContain(
        `${es ? ', agrupado por' : ', grouped by'} ${RAW} ${es ? 'por' : 'by'} month`,
      );
      expect(line).toContain(es ? ', donde ' : ', where ');
      expect(line).toContain(RAW);
      expect(JSON.stringify({ r, models })).toBe(before);
    });
    it.each([
      0, 1, 2,
    ])('F-C retains state/count/eligibility while selecting whole waiting labels at%s', (count) => {
      for (const checkState of ['ok', 'checking', 'blocked'] as const) {
        const value = changes({
          count,
          checkState,
          cards: [card()],
          canApply: checkState === 'ok',
          applyNow: true,
          blockers:
            checkState === 'blocked' ? [{ code: 'raw', message: RAW }] : [],
        });
        const before = JSON.stringify(value);
        const h = createLocalizedChanges(t, locale),
          pill = h.planPill(value),
          reply = h.planReplyBlock(value);
        if (!count) {
          expect(pill).toBeNull();
          expect(reply).toBeNull();
          continue;
        }
        const waiting = es
          ? `${count} ${count === 1 ? 'cambio pendiente' : 'cambios pendientes'}`
          : `${count} ${count === 1 ? 'change' : 'changes'} waiting`;
        expect(reply?.label).toBe(waiting);
        expect(pill?.label).toContain(waiting);
        if (checkState === 'ok') {
          expect(pill?.long).toBe(waiting.replace(/^\d+ /, ''));
          expect(pill?.short).toBe(pill?.long);
        } else expect(pill?.long).toContain(waiting);
        expect(reply).toMatchObject({
          count,
          canApply: value.canApply,
          applyNow: true,
          lead: value.canApply ? 'apply' : 'review',
        });
        expect(JSON.stringify(value)).toBe(before);
      }
    });
  });
