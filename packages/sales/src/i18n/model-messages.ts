/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'sales.models.Agreement.label': 'Agreement',
  'sales.models.AttributionException.label': 'Attribution Exception',
  'sales.models.AttributionPolicy.label': 'Attribution Policy',
  'sales.models.Commission.label': 'Commission',
  'sales.models.CommissionAdjustment.label': 'Commission Adjustment',
  'sales.models.CommissionPayout.label': 'Commission Payout',
  'sales.models.CommissionPlan.label': 'Commission Plan',
  'sales.models.Earner.label': 'Earner',
  'sales.models.EarnerSourceAttribution.label': 'Earner Source Attribution',
  'sales.models.EarningEvent.label': 'Earning Event',
  'sales.models.ExecutedAgreement.label': 'Executed Agreement',
  'sales.models.Lead.label': 'Lead',
  'sales.models.Lead.description':
    'Lead is an identified prospect: a person/organization that showed intent but has not yet been qualified into an Opportunity.',
  'sales.models.Opportunity.label': 'Opportunity',
  'sales.models.Opportunity.description':
    'Opportunity is a qualified engagement: a deal with an expected value moving through the stages of a PipelineDefinition.',
  'sales.models.OpportunityConversion.label': 'Opportunity Conversion',
  'sales.models.OpportunityConversion.description':
    'OpportunityConversion records that a WON opportunity materialized into a downstream record — a client, project, contract, subscription, or any caller-defined kind.',
  'sales.models.PipelineDefinition.label': 'Pipeline Definition',
  'sales.models.PipelineDefinition.description':
    'PipelineDefinition names an ordered set of stages that opportunities move through. Tenants can configure several pipelines (for example, default, enterprise, and renewals) and reshape stages while retaining the Lead and Opportunity models.',
  'sales.models.PipelineStage.label': 'Pipeline Stage',
  'sales.models.PipelineStage.description':
    'PipelineStage is a configurable step within a pipeline.',
  'sales.models.Referral.label': 'Referral',
  'sales.models.ReferralAgreement.label': 'Referral Agreement',
  'sales.models.ReferralLink.label': 'Referral Link',
  'sales.models.ReferralLink.description':
    "A ReferralLink is the shareable artifact a Referrer distributes: a globally unique code (natural key ['code'] — codes resolve without knowing the tenant/program) plus an optional destination…",
  'sales.models.ReferralProgram.label': 'Referral Program',
  'sales.models.ReferralProgram.description':
    'A ReferralProgram anchors links, touches, referrals, agreements, and exceptions, and carries the program-level DEFAULTS:',
  'sales.models.ReferralTermSnapshot.label': 'Referral Term Snapshot',
  'sales.models.ReferralTouch.label': 'Referral Touch',
  'sales.models.Referrer.label': 'Referrer',
  'sales.models.Referrer.description':
    'Referrer is a ROLE model: it links an identity (smrt-profiles Profile) to referral activity (ReferralLinks, ReferralTouches, and Referrals reference referrerId).',
  'sales.models.ReferrerIdentifier.label': 'Referrer Identifier',
  'sales.models.ReferrerIdentifier.description':
    "A tenant's verified spelling, code, address, or other alias for a referrer.",
  'sales.models.SalesActivity.label': 'Sales Activity',
  'sales.models.SalesActivity.description':
    'SalesActivity is the shared trail for Leads and Opportunities: human touchpoints (note, call, email, meeting), next actions (task with dueAt/completedAt), and framework-written audit rows…',
  'sales.models.SalesRepresentative.label': 'Sales Representative',
  'sales.models.SalesRepresentative.description':
    'SalesRepresentative is a ROLE model: it links an identity (smrt-profiles Profile) to sales ownership (Leads/Opportunities reference ownerRepId).',
} as const;
