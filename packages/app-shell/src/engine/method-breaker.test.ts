import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from './method-breaker.ts';

const clock = () => {
  let t = 1000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe('CircuitBreaker', () => {
  it('opens after the threshold in a row, and a success resets the count', () => {
    const c = clock();
    const b = new CircuitBreaker({ threshold: 3, now: c.now });
    for (let i = 0; i < 2; i++) {
      expect(b.admit()).toBe(true);
      b.failure();
    }
    expect(b.admit()).toBe(true);
    b.success();
    for (let i = 0; i < 2; i++) {
      expect(b.admit()).toBe(true);
      b.failure();
    }
    expect(b.state).toBe('closed');
    expect(b.admit()).toBe(true);
    b.failure();
    expect(b.state).toBe('open');
    expect(b.opened).toBe(1);
    expect(b.admit()).toBe(false);
    expect(b.isOpen()).toBe(true);
  });

  it('lets exactly one probe through after the open time', () => {
    const c = clock();
    const states: string[] = [];
    const b = new CircuitBreaker({
      threshold: 1,
      openMs: 100,
      now: c.now,
      onChange: (s) => states.push(s),
    });
    b.admit();
    b.failure();
    c.advance(99);
    expect(b.admit()).toBe(false);
    c.advance(2);
    expect(b.isOpen()).toBe(false);
    expect(b.admit()).toBe(true); // the probe
    expect(b.admit()).toBe(false); // nobody else while it is out
    expect(b.isOpen()).toBe(true);
    b.success();
    expect(b.state).toBe('closed');
    expect(b.admit()).toBe(true);
    expect(states).toEqual(['open', 'half-open', 'closed']);
  });

  it('a failed probe reopens, a neutral probe leaves it for the next', () => {
    const c = clock();
    const b = new CircuitBreaker({ threshold: 1, openMs: 100, now: c.now });
    b.admit();
    b.failure();
    c.advance(101);
    b.admit();
    b.failure();
    expect(b.state).toBe('open');
    expect(b.opened).toBe(2);
    c.advance(101);
    expect(b.admit()).toBe(true);
    b.neutral();
    expect(b.state).toBe('half-open');
    expect(b.admit()).toBe(true);
    b.success();
    expect(b.state).toBe('closed');
  });

  it('refuses nonsense options', () => {
    expect(() => new CircuitBreaker({ threshold: 0 })).toThrow(RangeError);
    expect(() => new CircuitBreaker({ openMs: 1.5 })).toThrow(RangeError);
  });
});
