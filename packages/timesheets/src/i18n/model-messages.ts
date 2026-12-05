/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'timesheets.models.AttendanceBreak.label': 'Attendance Break',
  'timesheets.models.AttendanceBreak.description':
    'A paid or unpaid break inside one attendance punch.',
  'timesheets.models.AttendanceCorrection.label': 'Attendance Correction',
  'timesheets.models.AttendanceCorrection.description':
    "One append-only change to closed attendance: who changed whose time, why, and the before/after values as JSON (null for an addition's before or a removal's after).",
  'timesheets.models.AttendancePunch.label': 'Attendance Punch',
  'timesheets.models.AttendancePunch.description':
    'A tenant-scoped interval of attendance, independent of billable work.',
  'timesheets.models.AttendanceReplay.label': 'Attendance Replay',
  'timesheets.models.AttendanceReplay.description':
    'Durable offline-tap outcome; never exposed through generated operations.',
  'timesheets.models.AttendanceSegment.label': 'Attendance Segment',
  'timesheets.models.AttendanceSegment.description':
    'A running unit of work inside one attendance punch: a work reference plus an optional second (task) reference as queryable columns, so job costing can index and join them.',
  'timesheets.models.PeriodTimecard.label': 'Period Timecard',
  'timesheets.models.PeriodTimecard.description':
    "One person's immutable-on-confirmation period snapshot, in integer seconds.",
  'timesheets.models.ServiceChargeSnapshot.label': 'Service Charge Snapshot',
  'timesheets.models.ServiceChargeSnapshot.description':
    'Immutable client-charge snapshot for one approved time entry. Money is integer minor units, consistent with smrt-commerce (#2401).',
  'timesheets.models.ServiceCompensationSnapshot.label':
    'Service Compensation Snapshot',
  'timesheets.models.ServiceCompensationSnapshot.description':
    'Immutable provider-compensation snapshot for one approved time entry, kept separate from the client charge so the margin is charge - compensation.',
  'timesheets.models.ServiceTimeEntry.label': 'Service Time Entry',
  'timesheets.models.ServiceTimeEntry.description':
    'A person or agent worked this long on this thing, and someone approved it.',
  'timesheets.models.TimecardAdjustment.label': 'Timecard Adjustment',
  'timesheets.models.TimecardAdjustment.description':
    'Attributed append-only signed seconds; the confirmed base card never changes.',
  'timesheets.models.TimecardReopening.label': 'Timecard Reopening',
  'timesheets.models.TimecardReopening.description':
    'Append-only audit row for one reopening of a submitted or confirmed card: who reopened whose period, why, and the totals it had at that moment (base, adjustments and effective, in integer seconds).',
} as const;
