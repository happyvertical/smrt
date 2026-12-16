import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createLanCertificate, LAN_CERTIFICATE_NAME } from './certificate.js';

describe('createLanCertificate', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  it('issues a self-signed v3 certificate for the key with no expiry', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const certificate = new X509Certificate(
      createLanCertificate(privateKey, now),
    );
    expect(certificate.subject).toBe(`CN=${LAN_CERTIFICATE_NAME}`);
    expect(certificate.issuer).toBe(certificate.subject);
    expect(certificate.verify(certificate.publicKey)).toBe(true);
    expect(certificate.checkPrivateKey(privateKey)).toBe(true);
    expect(certificate.validFromDate.toISOString()).toBe(
      '2026-12-15T12:00:00.000Z',
    );
    expect(certificate.validToDate.toISOString()).toBe(
      '9999-12-31T23:59:59.000Z',
    );
    expect(certificate.subjectAltName).toBeUndefined();
    expect(certificate.ca).toBe(false);
  });

  it('uses GeneralizedTime from 2050 and a fresh positive serial each time', () => {
    const later = new X509Certificate(
      createLanCertificate(privateKey, new Date('2061-03-01T00:00:00Z')),
    );
    expect(later.validFromDate.toISOString()).toBe('2061-02-28T00:00:00.000Z');
    const again = new X509Certificate(createLanCertificate(privateKey));
    expect(again.serialNumber).not.toBe(later.serialNumber);
    expect(Number.parseInt(again.serialNumber.slice(0, 1), 16)).toBeLessThan(8);
    expect(again.serialNumber).toHaveLength(32);
  });

  it('refuses any key but an ECDSA P-256 private key', () => {
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const ed = generateKeyPairSync('ed25519');
    expect(() => createLanCertificate(p384.privateKey)).toThrow(TypeError);
    expect(() => createLanCertificate(ed.privateKey)).toThrow(TypeError);
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    expect(() => createLanCertificate(publicKey)).toThrow(TypeError);
  });
});
