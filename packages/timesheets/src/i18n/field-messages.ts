/** Pure authored field labels, selected by stable object/field identity. */
export const fieldEnglishMessages: Readonly<Record<string, string>> = {
  'timesheets.fields.AttendanceCorrection.subjectProfileId.label':
    'Subject profile',
  'timesheets.fields.AttendanceCorrection.actorProfileId.label':
    'Actor profile',
  'timesheets.fields.AttendanceCorrection.kind.label': 'Kind',
  'timesheets.fields.AttendanceCorrection.punchId.label': 'Punch',
  'timesheets.fields.AttendanceCorrection.targetId.label': 'Target id',
  'timesheets.fields.AttendanceCorrection.beforeState.label': 'Before state',
  'timesheets.fields.AttendanceCorrection.afterState.label': 'After state',
  'timesheets.fields.AttendanceCorrection.reason.label': 'Reason',
  'timesheets.fields.AttendanceCorrection.acknowledgementRequired.label':
    'Acknowledgement required',
  'timesheets.fields.AttendanceCorrection.acknowledgedAt.label':
    'Acknowledged at',
  'timesheets.fields.AttendanceCorrection.acknowledgedByProfileId.label':
    'Acknowledged by profile',
  'timesheets.fields.AttendancePunch.profileId.label': 'Profile',
  'timesheets.fields.AttendancePunch.startedAt.label': 'Started at',
  'timesheets.fields.AttendancePunch.endedAt.label': 'Ended at',
  'timesheets.fields.AttendancePunch.durationSeconds.label': 'Duration seconds',
  'timesheets.fields.AttendancePunch.unpaidBreakSeconds.label':
    'Unpaid break seconds',
  'timesheets.fields.AttendancePunch.reviewRequired.label': 'Review required',
  'timesheets.fields.AttendancePunch.autoCloseReason.label':
    'Auto close reason',
  'timesheets.fields.AttendancePunch.recordedOffline.label': 'Recorded offline',
  'timesheets.fields.AttendancePunch.source.label': 'Source',
  'timesheets.fields.AttendancePunch.deviceRefType.label': 'Device ref type',
  'timesheets.fields.AttendancePunch.deviceRefId.label': 'Device ref id',
  'timesheets.fields.AttendancePunch.serviceTimeEntryId.label':
    'Service time entry',
  'timesheets.fields.AttendancePunch.openSlot.label': 'Open slot',
  'timesheets.fields.AttendanceBreak.punchId.label': 'Punch',
  'timesheets.fields.AttendanceBreak.startedAt.label': 'Started at',
  'timesheets.fields.AttendanceBreak.endedAt.label': 'Ended at',
  'timesheets.fields.AttendanceBreak.paid.label': 'Paid',
  'timesheets.fields.AttendanceBreak.kind.label': 'Kind',
  'timesheets.fields.AttendanceBreak.openSlot.label': 'Open slot',
  'timesheets.fields.AttendanceSegment.punchId.label': 'Punch',
  'timesheets.fields.AttendanceSegment.profileId.label': 'Profile',
  'timesheets.fields.AttendanceSegment.workRefType.label': 'Work ref type',
  'timesheets.fields.AttendanceSegment.workRefId.label': 'Work ref id',
  'timesheets.fields.AttendanceSegment.taskRefType.label': 'Task ref type',
  'timesheets.fields.AttendanceSegment.taskRefId.label': 'Task ref id',
  'timesheets.fields.AttendanceSegment.kind.label': 'Kind',
  'timesheets.fields.AttendanceSegment.description.label': 'Description',
  'timesheets.fields.AttendanceSegment.startedAt.label': 'Started at',
  'timesheets.fields.AttendanceSegment.endedAt.label': 'Ended at',
  'timesheets.fields.AttendanceSegment.durationSeconds.label':
    'Duration seconds',
  'timesheets.fields.AttendanceSegment.closedReason.label': 'Closed reason',
  'timesheets.fields.AttendanceSegment.reviewRequired.label': 'Review required',
  'timesheets.fields.AttendanceSegment.openSlot.label': 'Open slot',
  'timesheets.fields.AttendanceReplay.replayKey.label': 'Replay key',
  'timesheets.fields.AttendanceReplay.content.label': 'Content',
  'timesheets.fields.AttendanceReplay.outcome.label': 'Outcome',
  'timesheets.fields.ServiceChargeSnapshot.timeEntryId.label': 'Time entry',
  'timesheets.fields.ServiceChargeSnapshot.amount.label': 'Amount',
  'timesheets.fields.ServiceChargeSnapshot.currency.label': 'Currency',
  'timesheets.fields.ServiceChargeSnapshot.pricingVersion.label':
    'Pricing version',
  'timesheets.fields.ServiceChargeSnapshot.strategy.label': 'Strategy',
  'timesheets.fields.ServiceChargeSnapshot.rateSnapshot.label': 'Rate snapshot',
  'timesheets.fields.ServiceChargeSnapshot.sourceChargeRef.label':
    'Source charge ref',
  'timesheets.fields.ServiceCompensationSnapshot.timeEntryId.label':
    'Time entry',
  'timesheets.fields.ServiceCompensationSnapshot.amount.label': 'Amount',
  'timesheets.fields.ServiceCompensationSnapshot.currency.label': 'Currency',
  'timesheets.fields.ServiceCompensationSnapshot.termsVersion.label':
    'Terms version',
  'timesheets.fields.ServiceCompensationSnapshot.rateSnapshot.label':
    'Rate snapshot',
  'timesheets.fields.ServiceTimeEntry.workRefType.label': 'Work ref type',
  'timesheets.fields.ServiceTimeEntry.workRefId.label': 'Work ref id',
  'timesheets.fields.ServiceTimeEntry.participantKind.label':
    'Participant kind',
  'timesheets.fields.ServiceTimeEntry.participantProfileId.label':
    'Participant profile',
  'timesheets.fields.ServiceTimeEntry.agentRef.label': 'Agent ref',
  'timesheets.fields.ServiceTimeEntry.source.label': 'Source',
  'timesheets.fields.ServiceTimeEntry.description.label': 'Description',
  'timesheets.fields.ServiceTimeEntry.startedAt.label': 'Started at',
  'timesheets.fields.ServiceTimeEntry.endedAt.label': 'Ended at',
  'timesheets.fields.ServiceTimeEntry.durationSeconds.label':
    'Duration seconds',
  'timesheets.fields.ServiceTimeEntry.evidence.label': 'Evidence',
  'timesheets.fields.ServiceTimeEntry.status.label': 'Status',
  'timesheets.fields.ServiceTimeEntry.submittedAt.label': 'Submitted at',
  'timesheets.fields.ServiceTimeEntry.submittedByProfileId.label':
    'Submitted by profile',
  'timesheets.fields.ServiceTimeEntry.approvedAt.label': 'Approved at',
  'timesheets.fields.ServiceTimeEntry.approvedByProfileId.label':
    'Approved by profile',
  'timesheets.fields.ServiceTimeEntry.approvalPath.label': 'Approval path',
  'timesheets.fields.ServiceTimeEntry.rejectedAt.label': 'Rejected at',
  'timesheets.fields.ServiceTimeEntry.rejectedByProfileId.label':
    'Rejected by profile',
  'timesheets.fields.ServiceTimeEntry.rejectionReason.label':
    'Rejection reason',
  'timesheets.fields.ServiceTimeEntry.correctionOfId.label': 'Correction of',
  'timesheets.fields.ServiceTimeEntry.metadata.label': 'Metadata',
  'timesheets.fields.PeriodTimecard.profileId.label': 'Profile',
  'timesheets.fields.PeriodTimecard.startsAt.label': 'Starts at',
  'timesheets.fields.PeriodTimecard.endsAt.label': 'Ends at',
  'timesheets.fields.PeriodTimecard.timezone.label': 'Timezone',
  'timesheets.fields.PeriodTimecard.rulesVersion.label': 'Rules version',
  'timesheets.fields.PeriodTimecard.rulesSnapshot.label': 'Rules snapshot',
  'timesheets.fields.PeriodTimecard.sourceSnapshot.label': 'Source snapshot',
  'timesheets.fields.PeriodTimecard.regularSeconds.label': 'Regular seconds',
  'timesheets.fields.PeriodTimecard.overtimeSeconds.label': 'Overtime seconds',
  'timesheets.fields.PeriodTimecard.totalSeconds.label': 'Total seconds',
  'timesheets.fields.PeriodTimecard.status.label': 'Status',
  'timesheets.fields.PeriodTimecard.submittedAt.label': 'Submitted at',
  'timesheets.fields.PeriodTimecard.submittedByProfileId.label':
    'Submitted by profile',
  'timesheets.fields.PeriodTimecard.confirmedAt.label': 'Confirmed at',
  'timesheets.fields.PeriodTimecard.confirmedByProfileId.label':
    'Confirmed by profile',
  'timesheets.fields.TimecardAdjustment.timecardId.label': 'Timecard',
  'timesheets.fields.TimecardAdjustment.profileId.label': 'Profile',
  'timesheets.fields.TimecardAdjustment.actorProfileId.label': 'Actor profile',
  'timesheets.fields.TimecardAdjustment.operationId.label': 'Operation id',
  'timesheets.fields.TimecardAdjustment.regularSeconds.label':
    'Regular seconds',
  'timesheets.fields.TimecardAdjustment.overtimeSeconds.label':
    'Overtime seconds',
  'timesheets.fields.TimecardAdjustment.reason.label': 'Reason',
  'timesheets.fields.TimecardReopening.timecardId.label': 'Timecard',
  'timesheets.fields.TimecardReopening.profileId.label': 'Profile',
  'timesheets.fields.TimecardReopening.actorProfileId.label': 'Actor profile',
  'timesheets.fields.TimecardReopening.operationId.label': 'Operation id',
  'timesheets.fields.TimecardReopening.fromStatus.label': 'From status',
  'timesheets.fields.TimecardReopening.reason.label': 'Reason',
  'timesheets.fields.TimecardReopening.previousState.label': 'Previous state',
};
