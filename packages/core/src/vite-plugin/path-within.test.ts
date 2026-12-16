import { describe, expect, it } from 'vitest';
import { isPathWithin, slashPath } from './path-within';

describe('isPathWithin (#6312)', () => {
  it('matches a forward-slash manifest path against a native Windows root', () => {
    expect(
      isPathWithin(
        'D:\\a\\app\\apps\\web',
        'D:/a/app/apps/web/src/lib/models/work/WorkItem.ts',
      ),
    ).toBe(true);
    expect(
      isPathWithin(
        'D:\\a\\app\\apps\\web\\src\\lib',
        'D:/a/app/apps/web/src/lib/models/x.ts',
      ),
    ).toBe(true);
  });

  it('ignores the case of a drive letter and a trailing separator', () => {
    expect(isPathWithin('d:\\app\\', 'D:/app/src/x.ts')).toBe(true);
  });

  it('keeps POSIX behaviour', () => {
    expect(isPathWithin('/home/u/app', '/home/u/app/src/lib/x.ts')).toBe(true);
    expect(isPathWithin('/home/u/app', '/home/u/other/x.ts')).toBe(false);
  });

  it('requires a directory boundary', () => {
    expect(isPathWithin('/app/web', '/app/web-other/src/x.ts')).toBe(false);
    expect(isPathWithin('C:\\app\\web', 'C:/app/web-other/x.ts')).toBe(false);
    expect(isPathWithin('/app/web', '/app/web')).toBe(false);
  });

  it('keeps a UNC prefix', () => {
    expect(slashPath('\\\\server\\share\\app')).toBe('//server/share/app');
    expect(
      isPathWithin('\\\\server\\share\\app', '//server/share/app/x.ts'),
    ).toBe(true);
  });
});
