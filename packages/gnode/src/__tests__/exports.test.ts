import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as gnode from '../index.js';

// Baseline smoke test for the quarantined stub gnode package. The package is
// quarantined (`private: true`, unimplemented 0.1.0 stub) and removed from
// lockstep npm releases until an approved multi-consumer L3 RFC exists.
describe('@happyvertical/smrt-gnode (quarantined stub)', () => {
  it('stays private with deprecated quarantine metadata in package.json', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { private?: boolean; deprecated?: string };

    expect(pkg.private).toBe(true);
    expect(pkg.deprecated).toContain('private: true');
    expect(pkg.deprecated).toContain('L3 RFC');
  });

  it('exports a version constant', () => {
    expect(typeof gnode.version).toBe('string');
    expect(gnode.version).toBe('0.1.0');
  });

  it('exports federation surface as non-breaking no-op stubs', async () => {
    const exports = Object.keys(gnode);
    expect(exports).toContain('version');
    expect(exports.length).toBeGreaterThan(1);

    const federation = new gnode.Federation();
    await expect(federation.discoverPeers()).resolves.toEqual([]);
    await expect(
      federation.exchangePeers({
        url: 'https://example.com',
        name: 'example',
        discoveredAt: new Date(0),
      }),
    ).resolves.toEqual([]);
    await expect(
      gnode.WebFingerProtocol.discover('example.com'),
    ).resolves.toBeNull();
    await expect(
      gnode.PeerExchangeProtocol.exchange('https://example.com'),
    ).resolves.toEqual([]);
  });
});
