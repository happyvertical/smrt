import { flushSync, mount, unmount } from 'svelte';
import { expect, it } from 'vitest';
import ModelReview from './ModelReview.svelte';

it('shows current and proposed bindings with distinct confirmation and cancellation actions', async () => {
  const target = document.createElement('div');
  const id = '901b793d-b11d-473e-a698-579fc3613c0d';
  const current = {
    tier: 'good',
    provider: 'openai',
    model: 'gpt-one',
    provenance: 'app-tier',
  };
  const component = mount(ModelReview, {
    target,
    props: {
      review: { id, current, proposed: { ...current, model: 'gpt-two' } },
    },
  });
  try {
    flushSync();
    expect(target.querySelector('dl')?.textContent).toMatch(
      /Current model.*gpt-one.*openai.*good.*Application tier setting\s*Proposed model.*gpt-two/s,
    );
    const form = target.querySelector('form');
    expect(form?.method).toBe('post');
    expect(form?.querySelector('input')?.value).toBe(id);
    expect(
      [...target.querySelectorAll('button')].map((button) => [
        button.textContent,
        button.getAttribute('formaction'),
      ]),
    ).toEqual([
      ['Confirm model change', `?/confirmModelReview&modelReview=${id}`],
      ['Cancel', `?/cancelModelReview&modelReview=${id}`],
    ]);
  } finally {
    await unmount(component);
  }
});
