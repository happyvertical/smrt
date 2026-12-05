/** Reviewer-only education handler copy. Provider instructions remain canonical. */
export const interfaceEnglishMessages = {
  'education.handlers.identify_assignment.label': 'Identify assignment',
  'education.handlers.identify_assignment.description':
    'Find the assigned lesson in a blank or completed scan. A guardian must resolve uncertain matches; this action does not capture work or apply grades.',
  'education.handlers.review_submission.label': 'Review submission',
  'education.handlers.review_submission.workbook.description':
    'Review visible responses from the current captured attempt. Unreadable or unsupported responses remain unassessed. Only an authorized guardian can apply the assessment.',
  'education.handlers.review_submission.standard.description':
    'Suggest marks and feedback for this captured attempt. Only a current authorized guardian decision may apply a grade.',
  'education.handlers.review_submission.current_attempt':
    'Current captured attempt (guardian review required).',
  'education.handlers.extract_questions.label': 'Extract questions',
  'education.handlers.extract_questions.description':
    'Review extracted printed questions, source answer keys and rubrics. Applying an approved extraction creates or links question records; it does not grade or attach learner work.',
  'education.handlers.identify_workbook_photo.label': 'Identify workbook photo',
  'education.handlers.identify_workbook_photo.description':
    'Identify work, lessons, covers, or reference material in workbook photos. Confirm uncertain matches; classification alone does not apply marks or record learning progress.',
} as const;
