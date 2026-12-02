import { writeFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import Harness from './LocalizationHarness.svelte';

describe('request-local sales SSR', () => {
  it('renders exact Spanish before any browser or lazy component registration and isolates requests', () => {
    const spanish = render(Harness, { props: { initialLocale: 'es' } }).body;
    if (process.env.SMRT_SSR_ARTIFACT)
      writeFileSync(process.env.SMRT_SSR_ARTIFACT, spanish);
    const english = render(Harness, { props: { initialLocale: 'en' } }).body;
    const spanishAgain = render(Harness, {
      props: { initialLocale: 'es' },
    }).body;
    expect(spanish).toContain('Crear prospecto');
    expect(spanish).toContain('Asignar responsable de Customer supplied');
    expect(english).toContain('Create lead');
    expect(english).not.toContain('Crear prospecto');
    expect(spanishAgain).toContain('Crear prospecto');
    expect(spanish).toContain('Customer supplied &lt;name>');
  });
});
