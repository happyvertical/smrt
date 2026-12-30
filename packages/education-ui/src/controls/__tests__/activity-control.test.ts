import type { ActivityAnswer } from '@happyvertical/smrt-education/activity';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ActivityControl from '../../ActivityControl.svelte';
import { activityExamples, createActivityExample } from '../../examples.js';

function mountActivity(id: string, initial: ActivityAnswer | null = null) {
  const definition = createActivityExample(id).draft.definition;
  const onanswer = vi.fn<(answer: ActivityAnswer | null) => void>();
  const view = render(ActivityControl, {
    definition,
    answer: initial,
    onanswer,
  });
  return {
    ...view,
    onanswer,
    sync: () => view.rerender({ answer: onanswer.mock.lastCall?.[0] ?? null }),
  };
}

describe('ActivityControl', () => {
  it.each(
    activityExamples,
  )('renders $label for editing and static review', async ({ id }) => {
    const { draft, sample } = createActivityExample(id);
    const onanswer = vi.fn();
    const { container, rerender } = render(ActivityControl, {
      definition: draft.definition,
      answer: sample,
      mode: 'preview',
      onanswer,
    });

    expect(
      container.querySelector('button, input, select, textarea'),
    ).not.toBeNull();
    await rerender({ mode: 'review' });
    expect(
      container.querySelector('button, input, select, textarea, summary'),
    ).toBeNull();
    expect(container.textContent?.trim().length).toBeGreaterThan(0);
    expect(onanswer).not.toHaveBeenCalled();
  });

  it('edits numeric multipart answers and clears a stale part', async () => {
    const { onanswer, sync } = mountActivity('multipart');
    const tens = screen.getByRole('spinbutton', { name: 'Number of tens' });
    await fireEvent.input(tens, { target: { value: '1' } });
    await sync();
    await fireEvent.click(screen.getByRole('radio', { name: 'Even' }));
    await sync();
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'multipart',
      parts: {
        tens: { kind: 'numeric', value: 1 },
        parity: { kind: 'selection', ids: ['even'] },
      },
    });
    await fireEvent.input(tens, { target: { value: '' } });
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'multipart',
      parts: { parity: { kind: 'selection', ids: ['even'] } },
    });
  });

  it('emits multiselection in display order and supports deselection', async () => {
    const { onanswer, sync } = mountActivity('multi-choice');
    const fog = screen.getByRole('checkbox', { name: 'Fog' });
    const rain = screen.getByRole('checkbox', { name: 'Rain' });
    await fireEvent.click(fog);
    await sync();
    await fireEvent.click(rain);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'selection',
      ids: ['rain', 'fog'],
    });
    await sync();
    await fireEvent.click(fog);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'selection',
      ids: ['rain'],
    });
  });

  it('keeps the exact tile and destination when a pupil fills a blank', async () => {
    const { onanswer, sync } = mountActivity('blanks');
    const first = screen.getByRole('combobox', { name: 'First blank' });
    const second = screen.getByRole('combobox', { name: 'Second blank' });
    await userEvent.selectOptions(first, 'winter');
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'matches',
      matches: { winter: 'first' },
    });
    await sync();
    expect(
      within(second).getByRole('option', { name: 'Winters' }),
    ).toBeDisabled();
  });

  it('places Hockey tiles with the keyboard and reconstructs labelled group counts', async () => {
    const user = userEvent.setup();
    const { onanswer, rerender, sync } = mountActivity('hockey');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Minute 1' })).toHaveFocus();
    await user.keyboard(' ');
    const destination = screen.getByRole('button', {
      name: 'Place in Group A',
    });
    expect(destination).toHaveTextContent('Place in Group A');
    expect(destination.getAttribute('aria-disabled')).toBe('false');
    destination.focus();
    await user.keyboard('{Enter}');
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'placement',
      placements: { 1: 'A' },
    });
    await sync();
    await rerender({ mode: 'review' });
    expect(screen.getByText('Group A (1)')).toBeInTheDocument();
    expect(screen.getByText('Minute 1')).toBeInTheDocument();
    expect(screen.getByText('Unplaced (11)')).toBeInTheDocument();
  });

  it('shows a kitten ten-frame and prevents exceeding its capacity', async () => {
    const { sample } = createActivityExample('kittens');
    const { container, onanswer } = mountActivity('kittens', sample);
    const frame = container.querySelector('[data-smrt-part="ten-frame"]');
    expect(frame?.children).toHaveLength(10);

    await userEvent.click(screen.getByRole('button', { name: 'Mouse 11' }));
    const destination = screen.getByRole('button', {
      name: 'Place in Box of ten',
    });
    expect(destination).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(destination);
    expect(onanswer).not.toHaveBeenCalled();
  });

  it('reorders chosen tiles and retains focus on the moved tile action', async () => {
    const { onanswer, rerender } = mountActivity('sentence', {
      kind: 'sequence',
      ids: ['red', 'leaves', 'fall'],
    });
    const earlier = screen.getByRole('button', {
      name: 'Move leaves at position 2 earlier',
    });
    await userEvent.click(earlier);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'sequence',
      ids: ['leaves', 'red', 'fall'],
    });
    await rerender({ answer: onanswer.mock.lastCall?.[0] ?? null });
    expect(
      screen.getByRole('button', { name: 'Move leaves at position 1 earlier' }),
    ).toHaveFocus();
  });

  it('announces fraction selections and lists the exact sections in review', async () => {
    const { onanswer, rerender, sync } = mountActivity('fraction-bar');
    await userEvent.click(
      screen.getByRole('button', { name: 'Section 3 of 4' }),
    );
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'segments',
      indices: [2],
    });
    await sync();
    expect(screen.getByText('1 of 4 selected')).toHaveAttribute(
      'aria-live',
      'polite',
    );
    await rerender({ mode: 'review' });
    expect(screen.getByText('Selected sections: 3')).toBeInTheDocument();
  });

  it('writes clock time as an integer minute offset', async () => {
    const { onanswer, rerender, sync } = mountActivity('clock');
    await fireEvent.input(screen.getByLabelText('Time'), {
      target: { value: '00:30' },
    });
    expect(onanswer).toHaveBeenLastCalledWith({ kind: 'numeric', value: 30 });
    await sync();
    await rerender({ mode: 'review' });
    expect(screen.getByText('00:30')).toBeInTheDocument();
  });

  it('declines overlapping time intervals and accepts adjacent intervals', async () => {
    const { onanswer } = mountActivity('time-strip', {
      kind: 'intervals',
      intervals: [{ start: 0, end: 3 }],
    });
    const start = screen.getByRole('spinbutton', { name: 'Start (minutes)' });
    const end = screen.getByRole('spinbutton', { name: 'End (minutes)' });
    const add = screen.getByRole('button', { name: 'Add interval' });
    await fireEvent.input(start, { target: { value: '2' } });
    await fireEvent.input(end, { target: { value: '6' } });
    await userEvent.click(add);
    expect(onanswer).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('does not overlap');
    await fireEvent.input(start, { target: { value: '3' } });
    await userEvent.click(add);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'intervals',
      intervals: [
        { start: 0, end: 3 },
        { start: 3, end: 6 },
      ],
    });
  });

  it('writes a map position through labelled coordinates and resets both on clear', async () => {
    const { onanswer, rerender, sync } = mountActivity('map-point');
    const across = screen.getByRole('spinbutton', { name: 'Across (%)' });
    const down = screen.getByRole('spinbutton', { name: 'Down (%)' });
    await fireEvent.input(across, { target: { value: '25' } });
    await fireEvent.input(down, { target: { value: '75' } });
    expect(onanswer).toHaveBeenLastCalledWith({ kind: 'point', x: 25, y: 75 });
    await sync();
    await rerender({ answer: null });
    expect(across).toHaveValue(null);
    expect(down).toHaveValue(null);
  });
});

describe('Visual activities', () => {
  it('toggles authored passage ranges inline and renders the exact saved text as a mark', async () => {
    const { container, onanswer, sync, rerender } = mountActivity('highlight');
    const gray = screen.getByRole('button', { name: 'gray' });
    expect(gray).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(gray);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'selection',
      ids: ['gray'],
    });
    await sync();
    expect(gray).toHaveAttribute('aria-pressed', 'true');

    await rerender({ mode: 'review' });
    expect(container.querySelector('mark')).toHaveTextContent('gray');
    expect(
      container.querySelector('[data-smrt-part="highlight-passage"]')
        ?.textContent,
    ).toBe('Two gray kittens chased a ball.');
    expect(screen.getByText('Selected parts')).toBeInTheDocument();
  });

  it('keeps map markers and the labelled region choices in sync', async () => {
    const { container, onanswer, sync, rerender } =
      mountActivity('map-regions');
    const marker = screen.getByRole('button', { name: '1 Forest' });
    const field = screen.getByRole('checkbox', { name: 'Forest' });
    await userEvent.click(marker);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'selection',
      ids: ['forest'],
    });
    await sync();
    expect(field).toBeChecked();
    await userEvent.click(field);
    expect(onanswer).toHaveBeenLastCalledWith({ kind: 'selection', ids: [] });
    await sync();
    expect(marker).toHaveAttribute('aria-pressed', 'false');

    await rerender({
      mode: 'review',
      answer: { kind: 'selection', ids: ['forest'] },
    });
    expect(
      container.querySelector(
        '[data-smrt-part="spatial-marker"][data-active="true"]',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Forest', { exact: true })).toBeInTheDocument();
  });

  it.each([
    ['shape-placement', 'Circle', 'circle'],
    ['diagram-labels', 'Leaves', 'leaf'],
  ])('places %s on the authored board and shows its occupant in review', async (id, label, itemId) => {
    const { container, onanswer, sync, rerender } = mountActivity(id);
    await userEvent.click(
      screen.getByRole('button', { name: label, exact: true }),
    );
    const target = screen.getByRole('button', {
      name: '1 Place in Top of page',
    });
    await userEvent.click(target);
    expect(onanswer).toHaveBeenLastCalledWith({
      kind: 'matches',
      matches: { [itemId]: 'top' },
    });
    await sync();

    await rerender({ mode: 'review' });
    expect(
      container.querySelector('[data-smrt-part="spatial-occupant"]'),
    ).toHaveTextContent(label);
    expect(screen.getByText('Top of page (1 / 1)')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
