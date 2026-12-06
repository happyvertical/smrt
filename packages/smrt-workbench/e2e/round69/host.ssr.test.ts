import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import HostFixture from './HostFixture.svelte';

it('renders request-local Workbench package captions from the owning catalog', () => {
  const spanish = render(HostFixture, { props: { initialLocale: 'es' } }).body;
  const english = render(HostFixture, { props: { initialLocale: 'en' } }).body;
  const spanishAgain = render(HostFixture, {
    props: { initialLocale: 'es' },
  }).body;
  expect.soft([...spanish.matchAll(/sin versión/g)]).toHaveLength(1);
  expect.soft([...spanishAgain.matchAll(/sin versión/g)]).toHaveLength(1);
  expect(english.match(/unversioned/g)).toHaveLength(2);
  expect(english).not.toContain('sin versión');
  expect(spanish).toContain('unversioned');
  expect(spanish).toContain('2.3.4-rc.1');
});
