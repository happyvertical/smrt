import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { SubscriptionPlan } from '../models/SubscriptionPlan.js';
import PlanPickerI18n from './__tests__/PlanPickerI18n.svelte';
import PlanPicker, { type PlanPickerPlan } from './PlanPicker.svelte';
import planPickerSource from './PlanPicker.svelte?raw';

// Keep exact amounts and wording while allowing the host's USD symbol (e.g. US$).
const usdFormat = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
});

describe('PlanPicker', () => {
  it('renders pricing labels from the host translation snapshot', () => {
    const { body } = render(PlanPickerI18n, {
      props: {
        plans: [
          {
            planKey: 'free',
            name: 'Free tier',
            pricingMode: 'free',
            priceAmount: 0,
            currency: 'USD',
            billingInterval: 'mois',
          },
          {
            planKey: 'pwyc',
            name: 'Flexible',
            pricingMode: 'pay_what_you_can',
            priceAmount: 0,
            minimumAmount: 500,
            suggestedAmount: 1500,
            currency: 'USD',
            billingInterval: 'mois',
          },
        ],
      },
    });
    expect(body).toContain('Gratuit');
    expect(body).toContain('Prix libre');
    expect(body).toContain(
      `Au moins ${new Intl.NumberFormat('fr', { style: 'currency', currency: 'USD' }).format(5)} par mois`,
    );
    expect(body).toContain(
      `Suggestion ${new Intl.NumberFormat('fr', { style: 'currency', currency: 'USD' }).format(15)} par mois`,
    );
    expect(body).not.toContain('Pay what you can');
    expect(body).not.toContain('Suggested');
  });

  it.each([
    'Host free',
    'Free',
    '',
  ])('preserves explicit host label %j including empty and English-looking overrides', (label) => {
    const { body } = render(PlanPickerI18n, {
      props: {
        locale: 'fr',
        messages: { 'subscriptions.picker.free': label },
        plans: [
          {
            planKey: 'free',
            name: 'Literal host name',
            description: 'Literal description',
            pricingMode: 'free',
            priceAmount: 0,
            currency: 'USD',
            billingInterval: 'custom interval',
          },
        ],
      },
    });
    const value = body.match(
      /<span[^>]*data-smrt-part="value"[^>]*>([\s\S]*?)<\/span>/,
    )?.[1];
    expect(value?.replace(/<!--[\s\S]*?-->/g, '').trim()).toBe(label);
    expect(body).toContain('Literal host name');
    expect(body).toContain('Literal description');
    expect(body).not.toContain('Gratuit');
    expect(body).not.toContain('0,00');
  });

  it.each([
    { locale: 'fr', expected: '0 feature' },
    { locale: 'en', expected: '0 features' },
  ])('uses $locale plural rules and formats a zero minimum without a zero suggestion', ({
    locale,
    expected,
  }) => {
    const { body } = render(PlanPickerI18n, {
      props: {
        locale,
        plans: [
          {
            planKey: 'pwyc',
            name: 'Raw plan',
            pricingMode: 'pay_what_you_can',
            priceAmount: 0,
            minimumAmount: 0,
            suggestedAmount: 0,
            currency: 'JPY',
            billingInterval: 'raw interval',
          },
        ],
      },
    });
    expect(body).toContain(expected);
    expect(body).toContain(
      `Au moins ${new Intl.NumberFormat(locale, { style: 'currency', currency: 'JPY' }).format(0)} par raw interval`,
    );
    expect(body).not.toContain('Suggestion');
  });

  it('labels free and pay-what-you-can terms without presenting a zero fixed price', () => {
    const { body } = render(PlanPicker, {
      props: {
        plans: [
          {
            planKey: 'free',
            name: 'Free tier',
            pricingMode: 'free',
            priceAmount: 0,
            currency: 'USD',
            billingInterval: 'month',
          },
          {
            planKey: 'pwyc',
            name: 'Flexible',
            pricingMode: 'pay_what_you_can',
            priceAmount: 0,
            minimumAmount: 500,
            suggestedAmount: 1500,
            currency: 'USD',
            billingInterval: 'month',
          },
        ],
      },
    });
    expect(body).toContain('Free');
    expect(body).toContain('Pay what you can');
    expect(body).toContain(`Minimum ${usdFormat.format(5)} / month`);
    expect(body).toContain(`Suggested ${usdFormat.format(15)} / month`);
    expect(body).not.toContain('$0.00');
  });

  it('keys serialized id-less plans by planKey', () => {
    const plans: PlanPickerPlan[] = [
      {
        planKey: 'starter',
        name: 'Starter',
        priceAmount: 0,
        currency: 'USD',
        billingInterval: 'month',
      },
      {
        planKey: 'pro',
        name: 'Pro',
        priceAmount: 10,
        currency: 'USD',
        billingInterval: 'month',
      },
    ];

    const { body } = render(PlanPicker, {
      props: { plans },
    });

    expect(body.match(/smrt-plan-picker__plan/g)).toHaveLength(2);
    expect(planPickerSource).toContain('{#each plans as plan (plan.planKey)}');
  });

  it('renders a minor-units price as major units', () => {
    // `priceAmount` is integer minor units (#2401), so 1999 is $19.99 — not
    // $1,999.00. Nothing asserted the rendered string before, which is exactly
    // how a unit change slips through a currency formatter unnoticed.
    const plans: PlanPickerPlan[] = [
      {
        planKey: 'pro',
        name: 'Pro',
        priceAmount: 1999,
        currency: 'USD',
        billingInterval: 'month',
      },
    ];

    const { body } = render(PlanPicker, { props: { plans } });

    expect(body).toContain('19.99');
    expect(body).not.toContain('1,999');
  });

  it('renders a zero-decimal currency without rescaling it', () => {
    // JPY has no minor unit, so ¥1999 must render as ¥1,999 rather than ¥19.99.
    const plans: PlanPickerPlan[] = [
      {
        planKey: 'jp',
        name: 'Japan',
        priceAmount: 1999,
        currency: 'JPY',
        billingInterval: 'month',
      },
    ];

    const { body } = render(PlanPicker, { props: { plans } });

    expect(body).toContain('1,999');
  });

  it('counts enabled features from the normal model serialization shape', () => {
    const plan = new SubscriptionPlan({
      planKey: 'pro',
      name: 'Pro',
      priceAmount: 10,
      currency: 'USD',
      billingInterval: 'month',
      features: JSON.stringify([
        'smrt:chat',
        { featureKey: 'smrt:projects', enabled: true },
        { featureKey: 'smrt:disabled', enabled: false },
      ]),
    });
    const serialized = plan.toJSON() as unknown as PlanPickerPlan;

    const { body } = render(PlanPicker, {
      props: { plans: [serialized] },
    });

    expect(body).toContain('2 features');
  });

  it('treats malformed serialized feature JSON as empty', () => {
    const plan: PlanPickerPlan = {
      planKey: 'broken',
      name: 'Broken',
      priceAmount: 0,
      currency: 'USD',
      billingInterval: 'month',
      features: '{bad json',
    };
    const { body } = render(PlanPicker, {
      props: { plans: [plan] },
    });

    expect(body).toContain('0 features');
  });
});
