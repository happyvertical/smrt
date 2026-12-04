import { render, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import Fixture from './phase-ten-presentation.fixture.svelte';

function requireElement<T extends Element>(
  root: ParentNode,
  selector: string,
): T {
  const result = root.querySelector<T>(selector);
  if (!result) throw new Error(`Missing mounted element: ${selector}`);
  return result;
}

it('keeps stock semantics and opaque text through real locale transitions', async () => {
  const view = render(Fixture);
  const { component, container } = view;
  const find = <T extends Element>(selector: string) =>
    requireElement<T>(container, selector);
  const board = find('[data-smrt-component="Board"]');
  const mode = (variant: string) =>
    find(`[data-case="${variant}"] .smrt-workspace-shell__mode-badge-label`);
  const activity = find('[data-smrt-component="ActivityItem"]');
  await tick();
  component.startJobs();
  await tick();
  expect(board).toHaveAttribute('aria-roledescription', 'board');
  expect(mode('mode-default')).toHaveTextContent('Local only');
  component.setLocale('es');
  await tick();
  expect(board).toHaveAttribute('aria-roledescription', 'tablero');
  expect(board).toHaveAttribute('aria-label', 'Board');
  expect(board).toHaveTextContent('Host card');
  expect(mode('mode-default')).toHaveTextContent('Solo local');
  expect(mode('mode-empty').textContent).toBe('');
  expect(mode('mode-literal')).toHaveTextContent('local-only');
  expect(mode('mode-unknown')).toHaveTextContent('future-mode');
  expect(activity).toHaveAttribute('data-status', 'running');
  expect(activity.querySelector('[data-smrt-part="title"]')).toHaveTextContent(
    'running',
  );
  expect(activity.querySelector('[data-smrt-part="status"]')).toHaveTextContent(
    'En ejecución',
  );
  const toasts = find('[data-smrt-component="ActivityToasts"]');
  expect(toasts.querySelectorAll('article')).toHaveLength(2);
  expect(toasts.querySelector('[data-status="running"]')).toHaveTextContent(
    'En ejecución',
  );
  expect(
    toasts.querySelector('[data-status="running"] strong'),
  ).toHaveTextContent('running');

  component.setLocale('ar-u-nu-arab');
  await tick();
  const progress = requireElement(activity, 'progress');
  expect(progress).toHaveAttribute('value', '75');
  expect(progress).toHaveAttribute('max', '100');
  expect(progress.textContent?.trim()).toBe(
    new Intl.NumberFormat('ar-u-nu-arab', {
      style: 'percent',
      maximumFractionDigits: 0,
    }).format(0.75),
  );
  expect(find('[title="Host badge"]')).toHaveTextContent('١');
  expect(
    find('[data-smrt-component="PhoneBottomBar"] [data-smrt-part="badge"]'),
  ).toHaveTextContent('٩+');
  expect(
    find(
      '[data-smrt-component="WorkspaceAccountMenu"] [data-smrt-part="trigger-badge"]',
    ),
  ).toHaveTextContent('٩٩+');
  expect(
    find('[data-smrt-component="SystemScopePanel"] header span'),
  ).toHaveTextContent('١');
  const crumb = find(
    '[data-smrt-component="Breadcrumbs"] a[href="/base/empty"]',
  );
  expect(crumb.textContent).toBe('');
});

it('translates the existing upload alert without rechecking or changing files', async () => {
  const onchange = vi.fn();
  const { component, container } = render(Fixture, { props: { onchange } });
  const form = requireElement<HTMLFormElement>(
    container,
    '[data-case="upload"]',
  );
  const input = requireElement<HTMLInputElement>(form, 'input[type=file]');
  const accepted = new File(['x'], 'SKU.pdf');
  await userEvent.upload(input, [accepted, new File(['big'], 'other.pdf')]);
  const alert = requireElement(form, '[role="alert"]');
  expect(alert).toHaveTextContent('1 file exceeds the maximum size of 1 B');
  component.setLocale('es');
  await tick();
  expect(alert).toHaveTextContent('1 archivo supera el tamaño máximo de 1 B');
  expect(onchange).toHaveBeenCalledExactlyOnceWith([accepted]);
  expect(form).toHaveTextContent('SKU.pdf');
});

it('routes stock section creation identically through either editor', async () => {
  const one = render(Fixture);
  const layout = requireElement<HTMLElement>(
    one.container,
    '[data-case="layout"]',
  );
  await userEvent.click(
    within(layout).getByRole('button', { name: 'New section' }),
  );
  expect(one.component.readLayout()?.customSections).toEqual([
    { id: 'custom:new-section', label: 'New section' },
  ]);
  one.unmount();

  const two = render(Fixture);
  two.component.setLocale('es');
  await tick();
  const nav = requireElement<HTMLElement>(two.container, '[data-case="nav"]');
  await userEvent.click(
    within(nav).getByRole('button', { name: 'Nueva sección' }),
  );
  expect(two.component.readLayout()?.customSections).toEqual([
    { id: 'custom:new-section', label: 'Nueva sección' },
  ]);
  const editor = requireElement<HTMLElement>(
    two.container,
    '[data-case="layout"]',
  );
  expect(
    within(editor).getByRole('switch', { name: 'Mostrar panel Focus' }),
  ).toBeInTheDocument();
  expect(
    within(editor)
      .getAllByRole('switch')
      .some((control) =>
        control.getAttribute('aria-label')?.includes('Barra lateral izquierda'),
      ),
  ).toBe(true);
});
