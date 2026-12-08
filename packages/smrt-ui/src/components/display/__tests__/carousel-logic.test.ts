import { describe, expect, it } from 'vitest';
import {
  clampCarouselIndex,
  DEFAULT_SWIPE_THRESHOLD,
  resolveCarouselKeyIndex,
  resolveSwipeDelta,
  stepCarouselIndex,
} from '../carousel-logic.js';

describe('carousel-logic', () => {
  describe('clampCarouselIndex', () => {
    it('clamps negative and overflow indices into bounds', () => {
      expect(clampCarouselIndex(-5, 3)).toBe(0);
      expect(clampCarouselIndex(0, 3)).toBe(0);
      expect(clampCarouselIndex(2, 3)).toBe(2);
      expect(clampCarouselIndex(10, 3)).toBe(2);
    });

    it('truncates fractional indices and handles empty/non-finite inputs', () => {
      expect(clampCarouselIndex(1.9, 3)).toBe(1);
      expect(clampCarouselIndex(Number.NaN, 3)).toBe(0);
      expect(clampCarouselIndex(Number.POSITIVE_INFINITY, 3)).toBe(0);
      expect(clampCarouselIndex(2, 0)).toBe(0);
      expect(clampCarouselIndex(2, -1)).toBe(0);
    });
  });

  describe('stepCarouselIndex', () => {
    it('stops at bounds when loop is false', () => {
      expect(stepCarouselIndex(0, -1, 3, false)).toBe(0);
      expect(stepCarouselIndex(0, 1, 3, false)).toBe(1);
      expect(stepCarouselIndex(2, 1, 3, false)).toBe(2);
      expect(stepCarouselIndex(2, -1, 3, false)).toBe(1);
    });

    it('wraps around at both ends when loop is true', () => {
      expect(stepCarouselIndex(0, -1, 3, true)).toBe(2);
      expect(stepCarouselIndex(2, 1, 3, true)).toBe(0);
      expect(stepCarouselIndex(1, 1, 3, true)).toBe(2);
    });

    it('handles single-item and empty lists safely', () => {
      expect(stepCarouselIndex(0, 1, 1, true)).toBe(0);
      expect(stepCarouselIndex(0, -1, 1, true)).toBe(0);
      expect(stepCarouselIndex(0, 1, 0, true)).toBe(0);
    });
  });

  describe('resolveSwipeDelta', () => {
    it('detects left and right swipes past threshold', () => {
      expect(resolveSwipeDelta(-DEFAULT_SWIPE_THRESHOLD, 0)).toBe(1);
      expect(resolveSwipeDelta(DEFAULT_SWIPE_THRESHOLD, 0)).toBe(-1);
      expect(resolveSwipeDelta(-80, 15)).toBe(1);
      expect(resolveSwipeDelta(80, -20)).toBe(-1);
    });

    it('ignores short drags and predominantly vertical gestures', () => {
      expect(resolveSwipeDelta(-20, 0)).toBe(0);
      expect(resolveSwipeDelta(39, 0)).toBe(0);
      expect(resolveSwipeDelta(-50, 80)).toBe(0);
      expect(resolveSwipeDelta(50, -60)).toBe(0);
      expect(resolveSwipeDelta(Number.NaN, 0)).toBe(0);
    });
  });

  describe('resolveCarouselKeyIndex', () => {
    it('maps ArrowLeft, ArrowRight, Home, and End', () => {
      expect(resolveCarouselKeyIndex('ArrowRight', 0, 4, false)).toBe(1);
      expect(resolveCarouselKeyIndex('ArrowLeft', 0, 4, false)).toBe(0);
      expect(resolveCarouselKeyIndex('ArrowLeft', 0, 4, true)).toBe(3);
      expect(resolveCarouselKeyIndex('Home', 2, 4, false)).toBe(0);
      expect(resolveCarouselKeyIndex('End', 1, 4, false)).toBe(3);
    });

    it('returns null for unhandled keys or empty lists', () => {
      expect(resolveCarouselKeyIndex('Enter', 0, 4, false)).toBeNull();
      expect(resolveCarouselKeyIndex('Tab', 0, 4, false)).toBeNull();
      expect(resolveCarouselKeyIndex('ArrowRight', 0, 0, false)).toBeNull();
    });
  });
});
