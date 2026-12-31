/** The person's yes or no before a browser agent acts (#6490). */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test-support/a11y';
import ConfirmGate from '../ConfirmGate.svelte';
import { type ConfirmGateRequest, isPersonsClick } from '../confirm-gate';

const request: ConfirmGateRequest = {
  action: 'Archive project',
  target: 'Spring newsletter',
  details: [{ label: 'Open items', value: '3' }],
  confirmLabel: 'Archive',
};

/** A click jsdom marks as the person's own; a script cannot do this. */
function clickAsPerson(target: HTMLElement, detail = 1): void {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    detail,
  });
  const implementation = Object.getOwnPropertySymbols(event).find(
    (symbol) => symbol.description === 'impl',
  );
  if (!implementation) throw new Error('missing JSDOM event internals');
  // dispatchEvent() resets the flag, so set it while the event is captured.
  window.addEventListener(
    'click',
    (dispatched) => {
      (dispatched as Event & Record<symbol, { isTrusted: boolean }>)[
        implementation
      ].isTrusted = true;
    },
    { capture: true, once: true },
  );
  target.dispatchEvent(event);
}

const allow = () => screen.getByRole('button', { name: 'Archive' });

/** Where a promise stands now, without waiting for the person. */
async function stateOf(promise: Promise<boolean>) {
  await tick();
  return Promise.race([promise, Promise.resolve('waiting')]);
}

async function ask(over: Partial<ConfirmGateRequest> = {}) {
  const view = render(ConfirmGate);
  const answer = view.component.ask({ ...request, ...over });
  await screen.findByRole('dialog');
  return { ...view, answer };
}

describe('isPersonsClick', () => {
  it('refuses an object that only claims to be a trusted event', () => {
    const claim = { isTrusted: true, detail: 1, eventPhase: 2 };
    expect(isPersonsClick(claim as MouseEvent)).toBe(false);
  });
});

describe('ConfirmGate', () => {
  it('shows the action, target and details, with cancel focused', async () => {
    const { container, answer } = await ask();
    const dialog = screen.getByRole('dialog', { name: 'Archive project?' });
    expect(dialog).toHaveTextContent('A browser agent wants to do this.');
    expect(dialog).toHaveTextContent('Spring newsletter');
    expect(screen.getByRole('term')).toHaveTextContent('Open items');
    expect(screen.getByRole('definition')).toHaveTextContent('3');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );
    await expectNoA11yViolations(container);
    expect(await stateOf(answer)).toBe('waiting');
  });

  it("allows on the person's own click", async () => {
    const { answer } = await ask();
    clickAsPerson(allow());
    await expect(answer).resolves.toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    ['a scripted click()', () => allow().click()],
    ['a dispatched event', () => fireEvent.click(allow())],
    ['the second half of a double-click', () => clickAsPerson(allow(), 2)],
  ])('ignores %s and keeps waiting', async (_what, click) => {
    const { answer } = await ask();
    await click();
    expect(await stateOf(answer)).toBe('waiting');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('refuses on Cancel, Escape and the backdrop', async () => {
    const view = render(ConfirmGate);
    for (const refuse of [
      () => userEvent.click(screen.getByRole('button', { name: 'Cancel' })),
      () => userEvent.keyboard('{Escape}'),
      () => userEvent.click(screen.getByRole('dialog')),
    ]) {
      const answer = view.component.ask(request);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus(),
      );
      await refuse();
      await expect(answer).resolves.toBe(false);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  });

  it('refuses when the caller aborts, before or during the request', async () => {
    const controller = new AbortController();
    const { component, answer } = await ask({ signal: controller.signal });
    controller.abort();
    await expect(answer).resolves.toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(
      component.ask({ ...request, signal: controller.signal }),
    ).resolves.toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refuses when the page goes away, and for good', async () => {
    const { component, answer, unmount } = await ask();
    unmount();
    await expect(answer).resolves.toBe(false);
    await expect(component.ask(request)).resolves.toBe(false);
  });

  it('never replaces the request on screen, from this gate or another', async () => {
    const { component, answer } = await ask();
    const other = render(ConfirmGate);
    await expect(
      component.ask({ ...request, target: 'Everything' }),
    ).resolves.toBe(false);
    await expect(
      other.component.ask({ ...request, target: 'Everything' }),
    ).resolves.toBe(false);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog')).toHaveTextContent('Spring newsletter');
    expect(screen.queryByText('Everything')).toBeNull();
    clickAsPerson(allow());
    await expect(answer).resolves.toBe(true);

    // The screen is free again.
    const next = other.component.ask(request);
    await screen.findByRole('dialog');
    clickAsPerson(allow());
    await expect(next).resolves.toBe(true);
  });

  it('shows what was asked, not what the caller wrote into it later', async () => {
    const details = [{ label: 'Amount', value: '10' }];
    const later = { ...request, details };
    const view = render(ConfirmGate);
    const answer = view.component.ask(later);
    details[0].value = '10000';
    later.target = 'Everything';
    await screen.findByRole('dialog');
    expect(screen.getByRole('definition')).toHaveTextContent(/^10$/);
    expect(screen.queryByText('Everything')).toBeNull();
    view.unmount();
    await expect(answer).resolves.toBe(false);
  });

  it('does not take the screen for a malformed request', async () => {
    const view = render(ConfirmGate);
    await expect(
      view.component.ask({ ...request, details: [null as never] }),
    ).rejects.toThrow();
    const answer = view.component.ask(request);
    await screen.findByRole('dialog');
    clickAsPerson(allow());
    await expect(answer).resolves.toBe(true);
  });
});
