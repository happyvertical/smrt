import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import { loadPlannerCatalogs } from '../src/lib/i18n/compressed-catalogs.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { resolveCatalogSnapshot } from '../src/lib/i18n/snapshot-data.ts';
import Fixture from './localization-mcp-frame.fixture.svelte';

it('boots the MCP iframe in its owned default locale while embedded HostPlanner inherits its caller', async () => {
  const snapshot = resolvePlannerSnapshot('es');
  const frameSnapshot = resolveCatalogSnapshot(
    assembleApplicationCatalog(await loadPlannerCatalogs()),
    'en',
  );
  const inherited = render(Fixture, {
    props: { snapshot, frame: false, frameSnapshot },
  }).body;
  const iframe = render(Fixture, {
    props: { snapshot, frame: true, frameSnapshot },
  }).body;
  expect(inherited).toContain(
    snapshot.messages['planner.copy.waiting_for_a_kitchen_plan_a5709a'],
  );
  expect(iframe).toContain('Waiting for a Kitchen plan…');
  expect(iframe).not.toContain(
    snapshot.messages['planner.copy.waiting_for_a_kitchen_plan_a5709a'],
  );
});
