import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fieldMessages = defineMessages({
  'sales.fields.commission.earnerid.description':
    'The affiliate who earned this commission.',
  'sales.fields.commission.amountcents.description':
    'How much was earned, in the smallest unit of the currency.',
  'sales.fields.commission.currency.description':
    'The currency the commission is paid in.',
  'sales.fields.commission.status.description':
    'Where the commission stands, from pending to paid.',
  'sales.fields.commission.dedupekey.description':
    'A reference that stops the same commission being recorded twice.',
  'sales.fields.commissionpayout.earnerid.description':
    'The affiliate being paid.',
  'sales.fields.commissionpayout.totalamountcents.description':
    'The total being paid, in the smallest unit of the currency.',
  'sales.fields.commissionpayout.currency.description':
    'The currency of the payment.',
  'sales.fields.commissionpayout.status.description':
    'Whether the payment is waiting, being sent, completed or failed.',
  'sales.fields.commissionpayout.paidat.description':
    'When the payment went out.',
  'sales.fields.commissionpayout.idempotencykey.description':
    'A reference that stops the same payout being made twice.',
  'sales.fields.earner.displayname.description':
    'The name this payee is paid under.',
  'sales.fields.earner.status.description': 'Whether this payee can be paid.',
  'sales.fields.lead.name.description': 'What you call this lead.',
  'sales.fields.lead.contactname.description': 'The person to talk to.',
  'sales.fields.lead.email.description': 'Their email address.',
  'sales.fields.lead.phone.description': 'Their phone number.',
  'sales.fields.lead.organizationname.description':
    'The company they are with.',
  'sales.fields.lead.ownerrepid.description':
    'The sales representative who owns this lead.',
  'sales.fields.lead.status.description':
    'Where the lead stands, for example new or qualified.',
  'sales.fields.opportunity.name.description': 'What you call this deal.',
  'sales.fields.opportunity.leadid.description': 'The lead it came from.',
  'sales.fields.opportunity.ownerrepid.description':
    'The sales representative who owns this deal.',
  'sales.fields.opportunity.pipelineid.description':
    'The pipeline it moves through.',
  'sales.fields.opportunity.stageid.description': 'The stage it is at now.',
  'sales.fields.opportunity.expectedvaluecents.description':
    'What you expect the deal to be worth, in cents.',
  'sales.fields.opportunity.currency.description':
    'The currency of that value.',
  'sales.fields.opportunity.probability.description':
    'How likely it is to close, as a decimal (0.5 is 50%).',
  'sales.fields.opportunity.expectedcloseat.description':
    'When you expect it to close.',
  'sales.fields.opportunity.status.description': 'open, won or lost.',
  'sales.fields.pipelinedefinition.key.description':
    'A short code for the pipeline.',
  'sales.fields.pipelinedefinition.name.description':
    'What the pipeline is called.',
  'sales.fields.pipelinedefinition.isdefault.description':
    'Whether this is the default pipeline for new deals.',
  'sales.fields.pipelinedefinition.status.description':
    'Whether the pipeline is active (accepts new deals) or archived.',
  'sales.fields.pipelinedefinition.metadata.description':
    'Extra details kept with the pipeline.',
  'sales.fields.pipelinestage.pipelineid.description':
    'The pipeline this stage belongs to.',
  'sales.fields.pipelinestage.key.description': 'A short code for the stage.',
  'sales.fields.pipelinestage.name.description': 'What the stage is called.',
  'sales.fields.pipelinestage.sortorder.description':
    'Where it comes in the pipeline.',
  'sales.fields.pipelinestage.probability.description':
    'How likely a deal at this stage is to close, as a decimal.',
  'sales.fields.pipelinestage.iswon.description':
    'Whether reaching this stage closes the deal as won.',
  'sales.fields.pipelinestage.islost.description':
    'Whether reaching this stage closes the deal as lost.',
  'sales.fields.salesactivity.subjectkind.description':
    'What the activity is about: a lead or an opportunity.',
  'sales.fields.salesactivity.subjectid.description':
    'The lead or opportunity it is about.',
  'sales.fields.salesactivity.activitykind.description':
    'The kind of activity, for example call, note or email.',
  'sales.fields.salesactivity.summary.description':
    'What happened or what needs doing.',
  'sales.fields.salesactivity.dueat.description': 'When it is due.',
  'sales.fields.salesactivity.completedat.description': 'When it was done.',
  'sales.fields.referral.referrerid.description':
    'The affiliate who sent this person.',
  'sales.fields.referral.programid.description':
    'The program this referral counts towards.',
  'sales.fields.referral.status.description':
    'Whether the referral is waiting, has led to a sale or has lapsed.',
  'sales.fields.referralprogram.key.description':
    'A short name for the program, used in links and reports.',
  'sales.fields.referralprogram.name.description':
    'What you call this program.',
  'sales.fields.referralprogram.status.description':
    'Whether the program is in draft, running or finished.',
  'sales.fields.referrer.displayname.description':
    'The name you know this affiliate by.',
  'sales.fields.referrer.status.description':
    'Whether this affiliate is approved to send you referrals.',
});
