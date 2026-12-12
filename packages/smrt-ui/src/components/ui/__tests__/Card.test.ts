/**
 * Component test for Card (Sweep S11, #1416).
 *
 * Mirrors the Button golden pattern: render → assert structure/variant → axe.
 * Card is a presentational surface — it has no interactive behavior of its own
 * (no clickable/keyboard handler in the source), so this suite covers rendering
 * of content/header/footer snippets, variant + padding classes, the hoverable
 * flag, attribute pass-through (`...rest`), and a11y.
 */
import { render, screen, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test-support/a11y';
import Card from '../Card.svelte';

/** Build a text Snippet for a Card slot. */
function textSnippet(text: string) {
  return createRawSnippet(() => ({ render: () => `<span>${text}</span>` }));
}

describe('Card', () => {
  it('renders children inside the card content region', () => {
    render(Card, { props: { children: textSnippet('Body text') } });
    expect(screen.getByText('Body text')).toBeInTheDocument();
  });

  it('applies the default variant and md padding classes', () => {
    const { container } = render(Card, {
      props: { children: textSnippet('Body') },
    });
    const card = container.querySelector('.smrt-card__root');
    expect(card).toHaveClass('smrt-card__default');
    expect(card).toHaveClass('smrt-card__padding-md');
  });

  it('reflects an explicit variant and padding', () => {
    const { container } = render(Card, {
      props: {
        variant: 'elevated',
        padding: 'lg',
        children: textSnippet('Body'),
      },
    });
    const card = container.querySelector('.smrt-card__root');
    expect(card).toHaveClass('smrt-card__elevated');
    expect(card).toHaveClass('smrt-card__padding-lg');
  });

  it('adds the hoverable class only when hoverable is true', () => {
    const { container: plain } = render(Card, {
      props: { children: textSnippet('Body') },
    });
    expect(plain.querySelector('.smrt-card__root')).not.toHaveClass(
      'smrt-card__hoverable',
    );

    const { container: hover } = render(Card, {
      props: { hoverable: true, children: textSnippet('Body') },
    });
    expect(hover.querySelector('.smrt-card__root')).toHaveClass(
      'smrt-card__hoverable',
    );
  });

  it('renders header and footer slots when provided', () => {
    const { container } = render(Card, {
      props: {
        header: textSnippet('Header'),
        footer: textSnippet('Footer'),
        children: textSnippet('Body'),
      },
    });
    expect(container.querySelector('.smrt-card__header')).toBeInTheDocument();
    expect(container.querySelector('.smrt-card__footer')).toBeInTheDocument();
    expect(screen.getByText('Header')).toBeInTheDocument();
    expect(screen.getByText('Footer')).toBeInTheDocument();
  });

  it('omits header and footer regions when those slots are absent', () => {
    const { container } = render(Card, {
      props: { children: textSnippet('Body') },
    });
    expect(container.querySelector('.smrt-card__header')).toBeNull();
    expect(container.querySelector('.smrt-card__footer')).toBeNull();
  });

  it('forwards rest attributes (e.g. data-testid, aria-label) to the root', () => {
    const { container } = render(Card, {
      props: {
        'data-testid': 'profile-card',
        'aria-label': 'Profile',
        children: textSnippet('Body'),
      },
    });
    const card = container.querySelector('.smrt-card__root');
    expect(card).toHaveAttribute('data-testid', 'profile-card');
    expect(card).toHaveAttribute('aria-label', 'Profile');
  });

  it('keeps the accessible name of a native section or article', async () => {
    const title = 'Card heading';
    const children = createRawSnippet(() => ({
      render: () => `<h2 id="card-title">${title}</h2>`,
    }));
    const { rerender } = render(Card, {
      props: { as: 'section', 'aria-labelledby': 'card-title', children },
    });

    const section = screen.getByRole('region', { name: title });
    expect(section.tagName).toBe('SECTION');
    expect(within(section).getByRole('heading', { name: title })).toBeVisible();

    await rerender({ as: 'article' });
    expect(screen.getByRole('article', { name: title }).tagName).toBe(
      'ARTICLE',
    );
  });

  it('keeps an anchor as the focusable card root and forwards link attributes', () => {
    render(Card, {
      props: {
        as: 'a',
        href: '/orders',
        target: '_blank',
        rel: 'noopener',
        class: 'inventory-link',
        children: textSnippet('12 Orders'),
      },
    });

    const link = screen.getByRole('link', { name: '12 Orders' });
    expect(link).toHaveAttribute('href', '/orders');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
    expect(link).toHaveClass('inventory-link', 'smrt-card__root');
    link.focus();
    expect(link).toHaveFocus();
  });

  it('is axe-clean for a content-only card', async () => {
    const { container } = render(Card, {
      props: { children: textSnippet('Accessible body') },
    });
    await expectNoA11yViolations(container);
  });

  it('is axe-clean with header and footer regions', async () => {
    const { container } = render(Card, {
      props: {
        variant: 'outlined',
        header: textSnippet('Heading'),
        footer: textSnippet('Actions'),
        children: textSnippet('Accessible body'),
      },
    });
    await expectNoA11yViolations(container);
  });
});
