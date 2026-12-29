import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import PhonePages from '../PhonePages.svelte';
import { opensOnPhone } from '../phone-pages.js';

const pages = ['/', '/m/', '/reports'];
afterEach(() => document.body.replaceChildren());

it('reads the list as the phone listener does', () => {
  for (const path of ['/', '/m/Customer', '/m/Customer/1', '/reports'])
    expect(opensOnPhone(pages, path), path).toBe(true);
  for (const path of ['/m/', '/m', '/reports/x', '/settings', '/reports2'])
    expect(opensOnPhone(pages, path), path).toBe(false);
});

it('says where a page is opened instead of following its link', async () => {
  render(PhonePages, { props: { pages } });
  const link = (href: string) => {
    const made = document.createElement('a');
    made.href = href;
    made.textContent = href;
    document.body.append(made);
    return made;
  };
  const followed: string[] = [];
  const stop = (event: MouseEvent) => {
    if (!event.defaultPrevented)
      followed.push((event.target as HTMLAnchorElement).pathname);
    event.preventDefault();
  };
  document.addEventListener('click', stop);
  const user = userEvent.setup();
  await user.click(link('/m/Customer'));
  expect(followed).toEqual(['/m/Customer']);
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(link('/settings/backup'));
  expect(await screen.findByRole('dialog')).toHaveTextContent(
    'Do this on your computer',
  );
  expect(followed).toEqual(['/m/Customer']);
  document.removeEventListener('click', stop);
});
