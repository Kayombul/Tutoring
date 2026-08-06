import 'package:flutter_test/flutter_test.dart';
import 'package:peertute/core/models.dart';
import 'package:peertute/features/session/session_view.dart';

// Student id '1', tutor id '2'.
Session makeSession(String status, {Map<String, dynamic> extra = const {}}) {
  return Session.fromJson({
    'id': '10',
    'student': {'id': '1', 'name': 'Temba'},
    'tutor': {'id': '2', 'name': 'Alice'},
    'course': {'id': '5', 'code': 'CSC1000', 'title': 'Intro'},
    'status': status,
    'timerAgreement': 'pending',
    'paymentAckStudent': false,
    'paymentAckTutor': false,
    'createdAt': '2026-07-16T08:00:00.000Z',
    ...extra,
  });
}

void main() {
  const studentId = '1';
  const tutorId = '2';

  group('SessionView (student perspective)', () {
    test('requested → cancel only', () {
      final v = SessionView(makeSession('requested'), studentId);
      expect(v.iAmStudent, isTrue);
      expect(v.counterpartyName, 'Alice');
      expect(v.phase.title, 'Requested');
      expect(v.actions, [SessionAction.cancel]);
    });

    test('confirmed, neither started → ready to start + can start & cancel', () {
      final v = SessionView(makeSession('confirmed'), studentId);
      expect(v.phase.title, 'Ready to start');
      expect(v.actions, containsAll([SessionAction.startTimer, SessionAction.cancel]));
    });

    test('confirmed, I started, waiting on other', () {
      final v = SessionView(
        makeSession('confirmed', extra: {'studentTimerStart': '2026-07-16T09:00:00.000Z'}),
        studentId,
      );
      expect(v.myStarted, isTrue);
      expect(v.phase.title, 'Waiting for Alice');
      expect(v.actions.contains(SessionAction.startTimer), isFalse);
    });

    test('in_progress → stop my timer', () {
      final v = SessionView(makeSession('in_progress'), studentId);
      expect(v.phase.title, 'In session');
      expect(v.actions, [SessionAction.stopTimer]);
    });

    test('in_progress, both stopped & disputed → can re-stop to adjust', () {
      final v = SessionView(
        makeSession('in_progress', extra: {
          'studentTimerStart': '2026-07-16T09:00:00.000Z',
          'studentTimerEnd': '2026-07-16T10:00:00.000Z',
          'tutorTimerStart': '2026-07-16T09:00:00.000Z',
          'tutorTimerEnd': '2026-07-16T10:30:00.000Z',
          'timerAgreement': 'disputed',
        }),
        studentId,
      );
      expect(v.disputed, isTrue);
      expect(v.phase.title, 'Times don’t match');
      expect(v.actions, [SessionAction.stopTimer]);
    });

    test('completed, I have not acked → confirm payment', () {
      final v = SessionView(makeSession('completed', extra: {'lockedMinutes': 60}), studentId);
      expect(v.phase.title, 'Confirm payment');
      expect(v.actions, [SessionAction.acknowledgePayment]);
    });

    test('completed, I acked, waiting on other → no actions', () {
      final v = SessionView(makeSession('completed', extra: {'paymentAckStudent': true}), studentId);
      expect(v.phase.title, 'Waiting on payment');
      expect(v.actions, isEmpty);
    });

    test('closed → leave a review', () {
      final v = SessionView(makeSession('closed', extra: {'lockedMinutes': 90}), studentId);
      expect(v.phase.title, 'Completed');
      expect(v.actions, [SessionAction.review]);
    });
  });

  // URGENT_BUGS items 8 and 9. The rule under test is that a timer only counts while BOTH
  // parties are started and NEITHER has stopped — everything else is a wait, and the UI
  // has to say which kind of wait it is.
  group('timer sub-state', () {
    const bothStarted = {
      'studentTimerStart': '2026-07-16T09:00:00.000Z',
      'tutorTimerStart': '2026-07-16T09:02:00.000Z',
    };

    test('started alone reads as awaiting the other party, never as running', () {
      final v = SessionView(
        makeSession('confirmed', extra: {'studentTimerStart': '2026-07-16T09:00:00.000Z'}),
        studentId,
      );
      expect(v.timerStateFor(mine: true), TimerState.awaitingOther);
      expect(v.timerStateFor(mine: false), TimerState.notStarted);
      expect(v.s.elapsed(DateTime.parse('2026-07-16T09:30:00.000Z')), Duration.zero);
    });

    test('both started and neither stopped → running for both', () {
      final v = SessionView(makeSession('in_progress', extra: bothStarted), studentId);
      expect(v.timerStateFor(mine: true), TimerState.running);
      expect(v.timerStateFor(mine: false), TimerState.running);
      expect(v.paused, isFalse);
    });

    test('elapsed runs from the LATER start, since neither timer ran before that', () {
      final v = SessionView(makeSession('in_progress', extra: bothStarted), studentId);
      expect(v.s.elapsed(DateTime.parse('2026-07-16T09:32:00.000Z')), const Duration(minutes: 30));
    });

    test('one stop pauses the other party and freezes the clock', () {
      final v = SessionView(
        makeSession('in_progress', extra: {
          ...bothStarted,
          'tutorTimerEnd': '2026-07-16T10:02:00.000Z',
        }),
        studentId,
      );
      expect(v.paused, isTrue);
      expect(v.timerStateFor(mine: false), TimerState.stopped);
      expect(v.timerStateFor(mine: true), TimerState.paused);
      // Frozen: an hour later than the stop still reports the time at the stop.
      expect(v.s.elapsed(DateTime.parse('2026-07-16T11:00:00.000Z')), const Duration(minutes: 60));
      expect(v.waitingOnMe, isTrue);
      expect(v.phase.title, 'Confirm to finish');
    });

    test('the party who stopped first is waiting, not being waited on', () {
      final v = SessionView(
        makeSession('in_progress', extra: {
          ...bothStarted,
          'studentTimerEnd': '2026-07-16T10:02:00.000Z',
        }),
        studentId,
      );
      expect(v.paused, isTrue);
      expect(v.waitingOnMe, isFalse);
      expect(v.phase.title, 'Waiting for Alice');
    });

    test('auto-ended session says so instead of implying both parties agreed', () {
      final v = SessionView(
        makeSession('completed', extra: {
          ...bothStarted,
          'studentTimerEnd': '2026-07-16T10:02:00.000Z',
          'tutorTimerEnd': '2026-07-16T10:02:00.000Z',
          'lockedMinutes': 60,
          'autoEndedAt': '2026-07-16T10:32:00.000Z',
        }),
        studentId,
      );
      expect(v.autoEnded, isTrue);
      expect(v.phase.title, 'Ended automatically');
      // Still needs a payment ack — an automatic end doesn't settle the money.
      expect(v.actions, [SessionAction.acknowledgePayment]);
    });

    test('a normal mutual finish is not flagged as automatic', () {
      final v = SessionView(makeSession('completed', extra: {'lockedMinutes': 60}), studentId);
      expect(v.autoEnded, isFalse);
      expect(v.phase.title, 'Confirm payment');
    });
  });

  group('SessionView (tutor perspective)', () {
    test('requested → accept + decline; counterparty is the student', () {
      final v = SessionView(makeSession('requested'), tutorId);
      expect(v.iAmTutor, isTrue);
      expect(v.counterpartyName, 'Temba');
      expect(v.actions, containsAll([SessionAction.accept, SessionAction.decline]));
    });
  });
}
