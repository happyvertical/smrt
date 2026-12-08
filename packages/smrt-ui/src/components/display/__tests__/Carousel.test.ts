import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test-support/a11y.js';
import CarouselTestHarness, {
  type SlideItem,
} from './CarouselTestHarness.svelte';

const ITEMS: SlideItem[] = [
  { id: 'a', title: 'First design', caption: 'Light theme mockup' },
  { id: 'b', title: 'Second design', caption: 'Dark theme mockup' },
  { id: 'c', title: 'Third design', caption: 'Mobile layout' },
];

const rootOf = (container: HTMLElement) =>
  container.querySelector('[data-smrt-component="Carousel"]') as HTMLElement;

describe('Carousel', () => {
  it('renders the active slide, ARIA semantics, and live counter with no a11y violations', async () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS, label: 'Design pack' },
    });

    const root = rootOf(container);
    expect(root).toBeInTheDocument();
    expect(root).toHaveAttribute('aria-roledescription', 'carousel');
    expect(root).toHaveAttribute('aria-label', 'Design pack');

    const slidePanel = container.querySelector('[data-smrt-part="panel"]');
    expect(slidePanel).toHaveAttribute('role', 'group');
    expect(slidePanel).toHaveAttribute('aria-roledescription', 'slide');
    expect(slidePanel).toHaveAttribute('aria-label', 'Slide 1 of 3');

    expect(screen.getByText('First design')).toBeInTheDocument();
    const counter = container.querySelector('[data-smrt-part="status"]');
    expect(counter).toHaveAttribute('aria-live', 'polite');
    expect(counter).toHaveTextContent('1 / 3');

    expect(
      screen.getByRole('button', { name: 'Previous slide' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('button', { name: 'Next slide' }),
    ).not.toHaveAttribute('aria-disabled');

    await expectNoA11yViolations(container);
  });

  it('supports default children snippet when slide snippet is omitted', () => {
    render(CarouselTestHarness, {
      props: { items: ITEMS, useChildren: true },
    });

    expect(screen.getByText('First design')).toBeInTheDocument();
    expect(screen.getByTestId('slide-index')).toHaveTextContent('0');
  });

  it('navigates with Previous and Next buttons and updates bind:index and onchange', async () => {
    const onchange = vi.fn();
    render(CarouselTestHarness, {
      props: { items: ITEMS, onchange },
    });

    const prev = screen.getByRole('button', { name: 'Previous slide' });
    const next = screen.getByRole('button', { name: 'Next slide' });

    await fireEvent.click(next);
    expect(screen.getByText('Second design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('1');
    expect(onchange).toHaveBeenCalledWith(1, ITEMS[1]);
    expect(prev).not.toHaveAttribute('aria-disabled');

    next.focus();
    await fireEvent.click(next);
    expect(screen.getByText('Third design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('2');
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).not.toBeDisabled();
    expect(document.activeElement).toBe(next);

    // Clicking an aria-disabled control at the endpoint is a no-op
    await fireEvent.click(next);
    expect(screen.getByTestId('bound-index')).toHaveTextContent('2');
    expect(onchange).toHaveBeenCalledTimes(2);

    // Keyboard shortcut still bubbles from the focused endpoint button
    await fireEvent.keyDown(next, { key: 'ArrowLeft' });
    expect(screen.getByText('Second design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('1');
  });

  it('wraps around at both ends when loop is true', async () => {
    render(CarouselTestHarness, {
      props: { items: ITEMS, loop: true },
    });

    const prev = screen.getByRole('button', { name: 'Previous slide' });
    const next = screen.getByRole('button', { name: 'Next slide' });
    expect(prev).not.toHaveAttribute('aria-disabled');
    expect(next).not.toHaveAttribute('aria-disabled');

    await fireEvent.click(prev);
    expect(screen.getByText('Third design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('2');

    await fireEvent.click(next);
    expect(screen.getByText('First design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('0');
  });

  it('clamps out-of-range index safely', () => {
    render(CarouselTestHarness, {
      props: { items: ITEMS, index: 99 },
    });

    expect(screen.getByText('Third design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('2');
  });

  it('supports ArrowLeft, ArrowRight, Home, and End keyboard navigation', async () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS },
    });
    const root = rootOf(container);

    await fireEvent.keyDown(root, { key: 'ArrowRight' });
    expect(screen.getByText('Second design')).toBeInTheDocument();

    await fireEvent.keyDown(root, { key: 'End' });
    expect(screen.getByText('Third design')).toBeInTheDocument();

    await fireEvent.keyDown(root, { key: 'Home' });
    expect(screen.getByText('First design')).toBeInTheDocument();

    await fireEvent.keyDown(root, { key: 'ArrowLeft' });
    expect(screen.getByText('First design')).toBeInTheDocument();
  });

  it('does not hijack Arrow keys when focus is inside an editable input in a slide', async () => {
    render(CarouselTestHarness, {
      props: { items: ITEMS, includeInputInSlide: true },
    });

    const input = screen.getByLabelText('Slide note');
    await fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(screen.getByText('First design')).toBeInTheDocument();
    expect(screen.getByTestId('bound-index')).toHaveTextContent('0');
  });

  it('supports horizontal pointer swipe gestures while ignoring vertical drags', async () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS },
    });
    const viewport = container.querySelector(
      '[data-smrt-part="body"]',
    ) as HTMLElement;

    // Swipe left -> next slide
    await fireEvent.pointerDown(viewport, {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 200,
      clientY: 100,
    });
    await fireEvent.pointerUp(viewport, {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 120,
      clientY: 110,
    });
    expect(screen.getByText('Second design')).toBeInTheDocument();

    // Predominantly vertical drag -> ignored
    await fireEvent.pointerDown(viewport, {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 200,
      clientY: 100,
    });
    await fireEvent.pointerUp(viewport, {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 150,
      clientY: 220,
    });
    expect(screen.getByText('Second design')).toBeInTheDocument();

    // Swipe right -> previous slide
    await fireEvent.pointerDown(viewport, {
      pointerId: 3,
      pointerType: 'touch',
      clientX: 100,
      clientY: 100,
    });
    await fireEvent.pointerUp(viewport, {
      pointerId: 3,
      pointerType: 'touch',
      clientX: 180,
      clientY: 105,
    });
    expect(screen.getByText('First design')).toBeInTheDocument();
  });

  it('renders custom thumbnails and switches slides when clicked', async () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS, useCustomThumbnails: true },
    });

    expect(screen.getByTestId('thumb-0')).toHaveAttribute(
      'data-active',
      'true',
    );
    expect(screen.getByTestId('thumb-2')).toHaveAttribute(
      'data-active',
      'false',
    );

    await fireEvent.click(
      screen.getByRole('button', { name: 'Go to slide 3 of 3' }),
    );
    expect(screen.getByTestId('bound-index')).toHaveTextContent('2');
    expect(screen.getByTestId('thumb-2')).toHaveAttribute(
      'data-active',
      'true',
    );
    await expectNoA11yViolations(container);
  });

  it('renders default dot indicators when showThumbnails is true without a thumbnail snippet', async () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS, showThumbnails: true },
    });

    const dots = container.querySelectorAll('[data-smrt-part="indicator"]');
    expect(dots).toHaveLength(3);
    const secondBtn = screen.getByRole('button', {
      name: 'Go to slide 2 of 3',
    });
    await fireEvent.click(secondBtn);
    expect(secondBtn).toHaveAttribute('aria-current', 'true');
  });

  it('hides navigation controls for a single item and supports empty states', () => {
    const { rerender } = render(CarouselTestHarness, {
      props: { items: [ITEMS[0]], showThumbnails: true },
    });

    expect(
      screen.queryByRole('button', { name: 'Previous slide' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Next slide' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('1 / 1')).toBeInTheDocument();

    rerender({ items: [], useCustomEmpty: true });
    expect(screen.getByTestId('custom-empty')).toHaveTextContent(
      'Nothing here yet',
    );
  });

  it('clears pointer gesture state when a drag is released outside the viewport', async () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS },
    });
    const viewport = container.querySelector(
      '[data-smrt-part="body"]',
    ) as HTMLElement;

    // Start mouse drag inside viewport, release outside on window
    await fireEvent.pointerDown(viewport, {
      pointerId: 10,
      pointerType: 'mouse',
      button: 0,
      clientX: 200,
      clientY: 100,
    });
    await fireEvent.pointerUp(window, {
      pointerId: 10,
      pointerType: 'mouse',
      clientX: 40,
      clientY: 100,
    });
    expect(screen.getByText('First design')).toBeInTheDocument();

    // Subsequent click inside viewport at a different X should not trigger a stale swipe
    await fireEvent.pointerDown(viewport, {
      pointerId: 10,
      pointerType: 'mouse',
      button: 0,
      clientX: 50,
      clientY: 100,
    });
    await fireEvent.pointerUp(viewport, {
      pointerId: 10,
      pointerType: 'mouse',
      clientX: 50,
      clientY: 100,
    });
    expect(screen.getByText('First design')).toBeInTheDocument();
  });

  it('renders slide wrapper and passes undefined items to the snippet', () => {
    render(CarouselTestHarness, {
      props: { items: [undefined, ITEMS[1]] },
    });

    expect(screen.getByTestId('slide-content')).toHaveAttribute(
      'data-slide-id',
      'undefined',
    );
    expect(screen.getByTestId('slide-index')).toHaveTextContent('0');
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
  });

  it('hides the counter when showCounter is false', () => {
    const { container } = render(CarouselTestHarness, {
      props: { items: ITEMS, showCounter: false },
    });

    expect(
      container.querySelector('[data-smrt-part="status"]'),
    ).not.toBeInTheDocument();
  });
});
