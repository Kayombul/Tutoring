/**
 * PeerTute's community guidelines (URGENT_BUGS item 12), and the mapping from a reported
 * violation to the rule it breaks (item 13).
 *
 * Held in code rather than in the database on purpose. These are the terms a user agreed
 * to at a point in time, so what matters is that a given `version` string always means
 * exactly one text — which is true of a file under version control and is not true of a
 * table anyone with database access can edit. Acceptances record the version; the text for
 * that version is recoverable from git.
 *
 * **Changing these is a legal act, not a copy edit.** Any change to the substance requires
 * bumping the document's `version`, which puts every user back through the gate on their
 * next launch. Fixing a typo does not. There is no way to amend what someone already
 * agreed to, which is the point.
 *
 * Section ids are stable and referenced by {@link VIOLATION_TO_GUIDELINE}, which is what
 * lets a ban notice tell someone *which* rule they broke rather than just that they broke
 * one. Never renumber a section id; retire it and add a new one.
 */

export type GuidelinesAudience = 'student' | 'tutor';

export interface GuidelineSection {
  /** Stable across versions. Cited by ban notices — see VIOLATION_TO_GUIDELINE. */
  id: string;
  title: string;
  /** Paragraphs. Rendered as separate blocks by the app and the ban email. */
  body: string[];
}

export interface GuidelinesDocument {
  audience: GuidelinesAudience;
  /** Bump on any substantive change. Drives re-acceptance. */
  version: string;
  title: string;
  intro: string;
  sections: GuidelineSection[];
}

const STUDENT_GUIDELINES: GuidelinesDocument = {
  audience: 'student',
  version: '2026-08-06.1',
  title: 'PeerTute Community Guidelines',
  intro:
    'PeerTute connects you with other students who tutor. Sessions happen face to face, on '
    + 'campus, and money changes hands directly between you and your tutor. That only works '
    + 'if everyone behaves predictably. These are the rules you agree to by using PeerTute.',
  sections: [
    {
      id: 'honesty',
      title: 'Be who you say you are',
      body: [
        'Use your real name and your own contact details. Do not create an account for '
        + 'someone else or let anyone else use yours.',
        'Your tutor is meeting a stranger on your word. Misrepresenting who you are is one '
        + 'of the fastest ways to lose your account.',
      ],
    },
    {
      id: 'respect',
      title: 'Treat people decently',
      body: [
        'No harassment, threats, insults, discrimination, or sexual advances — in chat, in '
        + 'person, or afterwards.',
        'A tutoring session is not an opening to pursue someone socially. If the other '
        + 'person asks you to stop contacting them, stop.',
      ],
    },
    {
      id: 'attendance',
      title: 'Turn up, or say you cannot',
      body: [
        'If you book a session, attend it. If your plans change, cancel in the app as early '
        + 'as you can.',
        'Your tutor may have turned down other work or travelled to meet you. Not showing '
        + 'up without a word is recorded against your account.',
      ],
    },
    {
      id: 'timer',
      title: 'Use the timer honestly',
      body: [
        'Start the timer when the session actually starts and stop it when it actually ends. '
        + 'Both of you must start before either timer runs, and both must stop to finish.',
        'Do not leave the timer running to inflate a session, and do not stop it early to pay '
        + 'less for time you used. Where the two logged times disagree, PeerTute records the '
        + 'shorter one and a staff member reviews it.',
      ],
    },
    {
      id: 'payment',
      title: 'Pay what you agreed',
      body: [
        'The rate is agreed before the session. Pay it in full, promptly, and confirm the '
        + 'payment in the app.',
        'PeerTute does not hold or transfer your money — payment is directly between you and '
        + 'your tutor. Disputing a rate after the session, or refusing to pay for work done, '
        + 'is a serious violation.',
      ],
    },
    {
      id: 'safety',
      title: 'Meet somewhere sensible',
      body: [
        'Meet in public, on campus, in the kind of place other people are around — a library, '
        + 'a study room, a cafeteria.',
        'Do not pressure anyone to meet somewhere private or off campus. If a meeting place '
        + 'makes you uncomfortable, you are entitled to refuse it and report it.',
      ],
    },
    {
      id: 'privacy',
      title: 'Respect other people’s privacy',
      body: [
        'Do not share anyone’s phone number, email, photographs, or messages outside '
        + 'PeerTute without their permission.',
        'Screenshots and screen recording are blocked inside the app. Working around that to '
        + 'capture and share someone else’s conversation is a violation in itself.',
      ],
    },
    {
      id: 'academic-integrity',
      title: 'Get taught, not cheated for',
      body: [
        'Tutoring means help understanding your work. Do not ask a tutor to sit an exam, write '
        + 'an assessment, or complete graded work in your place.',
        'This is your university’s rule as much as ours, and the consequences there are '
        + 'worse than losing a PeerTute account.',
      ],
    },
    {
      id: 'enforcement',
      title: 'What happens if you break these rules',
      body: [
        'Reports are reviewed by PeerTute staff. Depending on what happened, an account can '
        + 'receive a strike, and three strikes suspend the account automatically.',
        'You are told when you receive a strike and how many remain. You are not told who '
        + 'reported you, and people you report are not told that you reported them.',
        'Serious violations — threats, assault, fraud — can suspend an account immediately, '
        + 'without strikes, and may be referred to your university or the authorities.',
      ],
    },
  ],
};

const TUTOR_GUIDELINES: GuidelinesDocument = {
  audience: 'tutor',
  version: '2026-08-06.1',
  title: 'PeerTute Tutor Guidelines',
  intro:
    'Tutoring on PeerTute means students rely on you, pay you, and meet you in person. These '
    + 'rules are in addition to the community guidelines you already accepted as a user, '
    + 'which still apply to you.',
  sections: [
    {
      id: 'competence',
      title: 'Only teach what you have actually passed',
      body: [
        'List a course only if you have taken and passed it. Your verification documents must '
        + 'be your own, genuine, and unaltered.',
        'Keep your course list current. If you no longer want to teach something, remove it '
        + 'rather than turning students down repeatedly.',
      ],
    },
    {
      id: 'reliability',
      title: 'Be reliable',
      body: [
        'Answer booking requests promptly, arrive on time, and stay for the session you '
        + 'agreed to.',
        'If you cannot make it, cancel in the app as early as you can. Repeated no-shows are '
        + 'recorded and will cost you your account.',
      ],
    },
    {
      id: 'pricing',
      title: 'Be straight about money',
      body: [
        'Your rate is what you published and agreed before the session. Do not raise it '
        + 'partway through, add charges that were never discussed, or make payment a condition '
        + 'of ending a session.',
        'Do not ask to be paid outside what was agreed in the app, and never ask a student for '
        + 'money before a session has happened.',
      ],
    },
    {
      id: 'timer',
      title: 'Use the timer honestly',
      body: [
        'Start when the session starts, stop when it ends. Both parties must agree to start, '
        + 'and both must stop to finish.',
        'Inflating logged time is taking money for work you did not do. PeerTute records the '
        + 'shorter of two disagreeing times and refers the session to staff.',
      ],
    },
    {
      id: 'conduct',
      title: 'Hold the professional line',
      body: [
        'You are in a position of some authority over someone who is paying you and often '
        + 'younger or earlier in their studies. Do not use it to pursue them socially or '
        + 'romantically, and do not comment on their appearance.',
        'No harassment, discrimination, threats, or sexual advances, during a session or '
        + 'afterwards.',
      ],
    },
    {
      id: 'safety',
      title: 'Meet in public',
      body: [
        'Hold sessions in public campus spaces. Never require a student to meet you somewhere '
        + 'private, off campus, or at your home as a condition of tutoring.',
        'If a student proposes somewhere you are not comfortable with, say no and report it.',
      ],
    },
    {
      id: 'privacy',
      title: 'Protect your students’ information',
      body: [
        'Do not share a student’s contact details, work, messages, or results with anyone.',
        'Do not use anything a student sends you as an example, publicly or privately, without '
        + 'asking them first.',
      ],
    },
    {
      id: 'academic-integrity',
      title: 'Never do the work for them',
      body: [
        'Do not sit exams or tests, write assignments, or complete graded work on a '
        + 'student’s behalf, however they ask and however much they offer.',
        'Teach them to do it. If a student pushes you toward doing the work for them, refuse '
        + 'and report it — you will not be penalised for their request.',
      ],
    },
    {
      id: 'enforcement',
      title: 'What happens if you break these rules',
      body: [
        'Reports are reviewed by PeerTute staff. Strikes accumulate against your account, and '
        + 'three suspend it automatically.',
        'You are told when you receive a strike and how many remain. You are not told who '
        + 'reported you.',
        'Serious violations can suspend an account immediately and may be referred to your '
        + 'university or the authorities. A suspended tutor is removed from search and cannot '
        + 'take bookings.',
      ],
    },
  ],
};

export const GUIDELINES: Record<GuidelinesAudience, GuidelinesDocument> = {
  student: STUDENT_GUIDELINES,
  tutor: TUTOR_GUIDELINES,
};

export const GUIDELINES_AUDIENCES: readonly GuidelinesAudience[] = ['student', 'tutor'];

export function guidelinesFor(audience: GuidelinesAudience): GuidelinesDocument {
  return GUIDELINES[audience];
}

/**
 * Which guideline section each reportable violation breaks (URGENT_BUGS item 13).
 *
 * Ids come from `reports/violation-categories.ts`. Both audiences use the same section ids
 * where the rule is shared, so a ban notice can cite the document the banned user actually
 * agreed to — a tutor is shown the tutor wording, a student the student wording.
 *
 * `other` maps to nothing on purpose: a staff member picked it precisely because no
 * category fitted, and inventing a citation would put words in their mouth. The notice
 * falls back to the free-text reason in that case.
 */
export const VIOLATION_TO_GUIDELINE: Record<string, string[]> = {
  no_show: ['attendance', 'reliability'],
  left_early: ['attendance', 'reliability'],
  payment_dispute: ['payment', 'pricing'],
  timer_abuse: ['timer'],
  harassment: ['respect', 'conduct'],
  inappropriate: ['respect', 'conduct'],
  unsafe_meetup: ['safety'],
  misrepresented: ['honesty', 'competence'],
  other: [],
};

/**
 * Resolves violation category ids to the sections of one audience's document that they
 * break, de-duplicated and in document order so a notice citing several reads coherently.
 */
export function sectionsForViolations(
  audience: GuidelinesAudience,
  categoryIds: readonly string[],
): GuidelineSection[] {
  const wanted = new Set(categoryIds.flatMap((id) => VIOLATION_TO_GUIDELINE[id] ?? []));
  return guidelinesFor(audience).sections.filter((s) => wanted.has(s.id));
}
