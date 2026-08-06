import {
  GUIDELINES,
  GUIDELINES_AUDIENCES,
  VIOLATION_TO_GUIDELINE,
  guidelinesFor,
  sectionsForViolations,
} from './guidelines.content';
import { VIOLATION_CATEGORY_IDS } from '../reports/violation-categories';

describe('guidelines content', () => {
  it.each(GUIDELINES_AUDIENCES)('%s document is complete and versioned', (audience) => {
    const doc = guidelinesFor(audience);
    expect(doc.version).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    expect(doc.title.trim().length).toBeGreaterThan(0);
    expect(doc.intro.trim().length).toBeGreaterThan(0);
    expect(doc.sections.length).toBeGreaterThan(0);
    for (const s of doc.sections) {
      expect(s.id).toMatch(/^[a-z-]+$/);
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.body.length).toBeGreaterThan(0);
      expect(s.body.every((p) => p.trim().length > 0)).toBe(true);
    }
  });

  it.each(GUIDELINES_AUDIENCES)('%s section ids are unique', (audience) => {
    const ids = guidelinesFor(audience).sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  /**
   * The ban notice cites sections by id. A category mapped to an id that no longer exists
   * would silently produce a notice citing nothing, which is exactly the "banned with no
   * explanation" failure item 13 was filed about.
   */
  it('every mapped section id exists in at least one document', () => {
    const known = new Set(
      GUIDELINES_AUDIENCES.flatMap((a) => guidelinesFor(a).sections.map((s) => s.id)),
    );
    for (const [category, ids] of Object.entries(VIOLATION_TO_GUIDELINE)) {
      for (const id of ids) {
        expect({ category, id, exists: known.has(id) }).toEqual({ category, id, exists: true });
      }
    }
  });

  it('every violation category the app can send has a mapping entry', () => {
    for (const id of VIOLATION_CATEGORY_IDS) {
      expect(Object.keys(VIOLATION_TO_GUIDELINE)).toContain(id);
    }
  });

  it('both documents carry an enforcement section, which is the ban notice fallback', () => {
    for (const audience of GUIDELINES_AUDIENCES) {
      expect(guidelinesFor(audience).sections.map((s) => s.id)).toContain('enforcement');
    }
  });

  describe('sectionsForViolations', () => {
    it('resolves a category to the audience-appropriate wording', () => {
      const asTutor = sectionsForViolations('tutor', ['no_show']);
      const asStudent = sectionsForViolations('student', ['no_show']);
      expect(asTutor.map((s) => s.id)).toEqual(['reliability']);
      expect(asStudent.map((s) => s.id)).toEqual(['attendance']);
    });

    it('de-duplicates and returns document order, not argument order', () => {
      const sections = sectionsForViolations('student', ['payment_dispute', 'respect', 'no_show']);
      const ids = sections.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      const order = GUIDELINES.student.sections.map((s) => s.id);
      const positions = ids.map((id) => order.indexOf(id));
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    });

    it('returns nothing for "other", so a notice never invents a citation', () => {
      expect(sectionsForViolations('student', ['other'])).toEqual([]);
    });

    it('ignores unknown categories rather than throwing', () => {
      expect(sectionsForViolations('student', ['not-a-real-category'])).toEqual([]);
    });
  });
});
