import { report_type } from '../generated/prisma/client';

/**
 * The violations a reporter can pick from (URGENT_BUGS item 10, "suggested violations as
 * tappable tabs").
 *
 * Kept as an app-layer list against a TEXT column rather than as `report_type` enum values,
 * following the reasoning already recorded in db/migrations/0020_notifications.sql: a
 * moderation vocabulary changes as staff learn what actually gets reported, and every
 * change to a Postgres enum is a migration.
 *
 * `report_type` is deliberately left alone. It has three values because it drives strike
 * *weighting* (a no-show is 0.5, misconduct is 1.0), and that is a different question from
 * what the reporter is describing. Each category below therefore declares which
 * report_type it implies, so the reporter picks something meaningful to them and the
 * weighting still follows the existing rule.
 */
export interface ViolationCategory {
  /** Stored in report.violation_category. */
  readonly id: string;
  /** Tab label shown in the app. */
  readonly label: string;
  /** Weighting bucket this category falls into. */
  readonly reportType: report_type;
}

export const VIOLATION_CATEGORIES: readonly ViolationCategory[] = [
  { id: 'no_show', label: 'Didn’t show up', reportType: report_type.no_show },
  { id: 'left_early', label: 'Left early', reportType: report_type.no_show },
  { id: 'payment_dispute', label: 'Payment problem', reportType: report_type.misconduct },
  { id: 'timer_abuse', label: 'Timer misuse', reportType: report_type.misconduct },
  { id: 'harassment', label: 'Harassment', reportType: report_type.misconduct },
  { id: 'inappropriate', label: 'Inappropriate behaviour', reportType: report_type.misconduct },
  { id: 'unsafe_meetup', label: 'Unsafe meetup', reportType: report_type.misconduct },
  { id: 'misrepresented', label: 'Not who they claimed', reportType: report_type.misconduct },
  { id: 'other', label: 'Something else', reportType: report_type.other },
];

const BY_ID = new Map(VIOLATION_CATEGORIES.map((c) => [c.id, c]));

export const VIOLATION_CATEGORY_IDS: readonly string[] = VIOLATION_CATEGORIES.map((c) => c.id);

export function findViolationCategory(id: string): ViolationCategory | undefined {
  return BY_ID.get(id);
}
