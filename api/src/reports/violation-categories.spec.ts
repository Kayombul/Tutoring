import { report_type } from '../generated/prisma/client';
import {
  VIOLATION_CATEGORIES,
  VIOLATION_CATEGORY_IDS,
  findViolationCategory,
} from './violation-categories';

describe('violation categories', () => {
  it('has unique ids', () => {
    expect(new Set(VIOLATION_CATEGORY_IDS).size).toBe(VIOLATION_CATEGORIES.length);
  });

  it('maps every category onto a real report_type weighting bucket', () => {
    const known = Object.values(report_type);
    for (const c of VIOLATION_CATEGORIES) {
      expect(known).toContain(c.reportType);
    }
  });

  it('resolves a known id, and returns undefined for anything else', () => {
    expect(findViolationCategory('harassment')?.reportType).toBe(report_type.misconduct);
    expect(findViolationCategory('not-a-category')).toBeUndefined();
  });

  /**
   * The point of deriving report_type from the category rather than trusting the client:
   * a no-show weighs 0.5 and misconduct weighs 1.0, so a client that could pick both
   * independently could file harassment at half weight.
   */
  it('weights the two no-show-shaped categories differently from misconduct', () => {
    expect(findViolationCategory('no_show')?.reportType).toBe(report_type.no_show);
    expect(findViolationCategory('left_early')?.reportType).toBe(report_type.no_show);
    expect(findViolationCategory('unsafe_meetup')?.reportType).toBe(report_type.misconduct);
  });

  it('every category has a non-empty human label for the tabs', () => {
    for (const c of VIOLATION_CATEGORIES) {
      expect(c.label.trim().length).toBeGreaterThan(0);
    }
  });
});
