import { describe, expect, it } from 'vitest';
import {
  deriveStates,
  type GraphNode,
  requirementsMap,
  transitiveRequirements,
  wouldCreateCycle,
} from '../graph.js';

function node(id: string, over: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    status: 'not_started',
    sortOrder: Number(id.replace(/\D/g, '')) || 0,
    waitingNote: '',
    signOffPending: false,
    ...over,
  };
}

const link = (itemId: string, blockedByItemId: string) => ({
  itemId,
  blockedByItemId,
});

describe('graph rules', () => {
  it('rejects self-links, direct cycles and transitive cycles', () => {
    const requires = requirementsMap([link('b', 'a'), link('c', 'b')]);
    expect(wouldCreateCycle('a', 'a', requires)).toBe(true);
    expect(wouldCreateCycle('a', 'b', requires)).toBe(true);
    expect(wouldCreateCycle('a', 'c', requires)).toBe(true);
    expect(wouldCreateCycle('c', 'a', requires)).toBe(false);
  });

  it('flattens a diamond once per requirement, dependencies first', () => {
    // top needs left and right; both need base.
    const requires = requirementsMap([
      link('top', 'left'),
      link('top', 'right'),
      link('left', 'base'),
      link('right', 'base'),
    ]);
    const flat = transitiveRequirements('top', requires);
    expect([...flat].sort()).toEqual(['base', 'left', 'right']);
    expect(flat.indexOf('base')).toBeLessThan(flat.indexOf('left'));
    expect(flat.indexOf('base')).toBeLessThan(flat.indexOf('right'));
  });

  it('derives done, ready, blocked, waiting and counts not_applicable as satisfied', () => {
    const nodes = [
      node('n1', { status: 'done' }),
      node('n2', { status: 'not_applicable' }),
      node('n3'),
      node('n4', { waitingNote: 'owner must pick a name' }),
      node('n5'),
    ];
    const requires = requirementsMap([
      link('n3', 'n1'),
      link('n3', 'n2'),
      link('n5', 'n4'),
      link('n5', 'n3'),
    ]);
    const states = deriveStates(nodes, requires);
    expect(states.get('n1')?.done).toBe(true);
    expect(states.get('n3')?.ready).toBe(true);
    expect(states.get('n4')?.waitingOnOwner).toBe(true);
    expect(states.get('n4')?.ready).toBe(false);
    const blocked = states.get('n5');
    expect(blocked?.blocked).toBe(true);
    // First unsatisfied blocker by sort order.
    expect(blocked?.blockedByItemId).toBe('n3');
    expect(blocked?.blockerItemIds).toEqual(['n3', 'n4']);
  });

  it('a closed item is never blocked or waiting', () => {
    const states = deriveStates(
      [node('n1'), node('n2', { status: 'done', waitingNote: 'x' })],
      requirementsMap([link('n2', 'n1')]),
    );
    expect(states.get('n2')?.blocked).toBe(false);
    expect(states.get('n2')?.waitingOnOwner).toBe(false);
  });
});
