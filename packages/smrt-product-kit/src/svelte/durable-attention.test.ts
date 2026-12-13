// @vitest-environment jsdom

import { render, screen, within } from '@happyvertical/smrt-vitest/svelte';
import { describe, expect, it } from 'vitest';
import {
  DurableAttentionConnections,
  type DurableAttentionConnectionsLabels,
  DurableAttentionConsent,
  type DurableAttentionConsentLabels,
} from './index.js';

const consentLabels: DurableAttentionConsentLabels = {
  heading: 'Connect Attention',
  client: 'Application',
  company: 'Company',
  readOnlyPurpose:
    'The application can only read your pending Attention items.',
  survivesLogoutAndCompanySwitch:
    'This connection stays active when you sign out or switch companies.',
  duration: (seconds) =>
    `This connection expires after ${seconds / 3600} hours.`,
  cancel: 'Cancel',
  approve: 'Allow read access',
};

const connectionsLabels: DurableAttentionConnectionsLabels = {
  heading: 'Attention connections',
  empty: 'No Attention connections.',
  unavailableCompany: 'Unavailable company',
  created: 'Connected',
  expires: 'Expires',
  revoked: 'Revoked',
  formatDate: (iso) => new Date(iso).toISOString().slice(0, 10),
  revoke: (company) => `Revoke access for ${company}`,
};

describe('durable Attention consent', () => {
  it('discloses the client, company, read access, duration, and survival', () => {
    render(DurableAttentionConsent, {
      props: {
        consent: {
          clientName: 'Companion <Preview>',
          companyName: 'West Company',
          expiresInSeconds: 172800,
          ticket: 'consent-ticket',
        },
        labels: consentLabels,
      },
    });
    const consent = within(
      screen.getByRole('region', { name: 'Connect Attention' }),
    );
    expect(consent.getByText('Companion <Preview>')).toBeTruthy();
    expect(consent.getByText('West Company')).toBeTruthy();
    expect(consent.getByText(consentLabels.readOnlyPurpose)).toBeTruthy();
    expect(
      consent.getByText('This connection expires after 48 hours.'),
    ).toBeTruthy();
    expect(
      consent.getByText(consentLabels.survivesLogoutAndCompanySwitch),
    ).toBeTruthy();
  });

  it('posts a distinct native decision with the ticket and preserves the OAuth URL', () => {
    const originalUrl = window.location.href;
    window.history.replaceState(
      null,
      '',
      '/oauth/authorize?client_id=approved&state=consumer-state',
    );
    try {
      render(DurableAttentionConsent, {
        props: {
          consent: {
            clientName: 'Companion',
            companyName: 'West Company',
            expiresInSeconds: 172800,
            ticket: 'consent-ticket',
          },
          labels: consentLabels,
        },
      });
      const cancel = screen.getByRole<HTMLButtonElement>('button', {
        name: consentLabels.cancel,
      });
      const approve = screen.getByRole<HTMLButtonElement>('button', {
        name: consentLabels.approve,
      });
      const form = cancel.form as HTMLFormElement;

      expect(approve.form).toBe(form);
      expect(form.method).toBe('post');
      expect(form.enctype).toBe('application/x-www-form-urlencoded');
      expect(form.action).toBe(window.location.href);
      expect(Object.fromEntries(new FormData(form, cancel))).toEqual({
        ticket: 'consent-ticket',
        decision: 'deny',
      });
      expect(Object.fromEntries(new FormData(form, approve))).toEqual({
        ticket: 'consent-ticket',
        decision: 'approve',
      });
      expect(Object.fromEntries(new FormData(form))).toEqual({
        ticket: 'consent-ticket',
      });
    } finally {
      window.history.replaceState(null, '', originalUrl);
    }
  });
});

describe('durable Attention connections', () => {
  it('posts only the selected grant across companies and displays revoked history', () => {
    render(DurableAttentionConnections, {
      props: {
        clientName: 'Companion',
        connections: [
          {
            id: 'north-grant',
            companyName: 'North Company',
            createdAt: '2026-12-01T16:00:00Z',
            expiresAt: '2026-12-31T16:00:00Z',
            revokedAt: null,
          },
          {
            id: 'west-grant',
            companyName: 'West Company',
            createdAt: '2026-12-02T16:00:00Z',
            expiresAt: '2027-01-01T16:00:00Z',
            revokedAt: null,
          },
          {
            id: 'revoked-grant',
            companyName: null,
            createdAt: null,
            expiresAt: '2026-12-31T16:00:00Z',
            revokedAt: '2026-12-03T16:00:00Z',
          },
        ],
        labels: connectionsLabels,
      },
    });

    expect(screen.getByText('Companion')).toBeTruthy();
    const [north, west, removed] = screen.getAllByRole('listitem');
    expect(within(north).getByText('2026-12-01')).toBeTruthy();
    expect(within(west).getByText('2027-01-01').getAttribute('datetime')).toBe(
      '2027-01-01T16:00:00Z',
    );
    const revoke = within(west).getByRole<HTMLButtonElement>('button', {
      name: 'Revoke access for West Company',
    });
    const form = revoke.form as HTMLFormElement;
    expect(form.method).toBe('post');
    expect(form.action).toBe(window.location.href);
    expect(Object.fromEntries(new FormData(form, revoke))).toEqual({
      grantId: 'west-grant',
    });
    expect(within(removed).getByText('Unavailable company')).toBeTruthy();
    expect(within(removed).getByText('Revoked')).toBeTruthy();
    expect(within(removed).queryByRole('button')).toBeNull();
  });

  it('shows a localized empty state', () => {
    render(DurableAttentionConnections, {
      props: {
        clientName: 'Companion',
        connections: [],
        labels: connectionsLabels,
      },
    });
    expect(screen.getByText(connectionsLabels.empty)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
