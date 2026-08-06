import '../../core/models.dart';

enum SessionAction { accept, decline, cancel, startTimer, stopTimer, acknowledgePayment, review }

/// How one party's half of the dual timer should read.
enum TimerState {
  /// Hasn't tapped start.
  notStarted,

  /// Started, but the other party hasn't — no time is accruing for anyone yet.
  awaitingOther,

  /// Both started, neither has stopped: the clock is running.
  running,

  /// The *other* party stopped, so this clock is frozen pending confirmation.
  paused,

  /// This party has stopped.
  stopped,
}

class Phase {
  const Phase(this.title, this.description);
  final String title;
  final String description;
}

/// Derives the session's sub-state and the current user's available actions from the raw
/// [Session] fields. The server is authoritative — this only decides what to *show*.
class SessionView {
  SessionView(this.s, this.myId);
  final Session s;
  final String myId;

  bool get iAmStudent => s.student.id == myId;
  bool get iAmTutor => s.tutor.id == myId;
  String get counterpartyName => iAmStudent ? s.tutor.name : s.student.name;
  String get counterpartyId => iAmStudent ? s.tutor.id : s.student.id;

  bool get myStarted => iAmStudent ? s.studentTimerStart != null : s.tutorTimerStart != null;
  bool get otherStarted => iAmStudent ? s.tutorTimerStart != null : s.studentTimerStart != null;
  bool get myStopped => iAmStudent ? s.studentTimerEnd != null : s.tutorTimerEnd != null;
  bool get otherStopped => iAmStudent ? s.tutorTimerEnd != null : s.studentTimerEnd != null;
  bool get myPaymentAck => iAmStudent ? s.paymentAckStudent : s.paymentAckTutor;
  bool get otherPaymentAck => iAmStudent ? s.paymentAckTutor : s.paymentAckStudent;
  bool get disputed => s.timerAgreement == 'disputed';

  /// The session ended on the clock rather than by agreement (URGENT_BUGS item 9).
  bool get autoEnded => s.autoEndedAt != null;

  /// One side has stopped and the other has not, so both clocks are pinned. Item 9's
  /// "the other party's timer must be paused" is this state, not a separate flag.
  bool get paused => s.stopPending;

  /// Whether the session is waiting specifically on *this* user to do something before it
  /// can move on — drives the urgent styling and is what the 30-minute auto-end is
  /// counting down against.
  bool get waitingOnMe =>
      (s.status == 'confirmed' && otherStarted && !myStarted) ||
      (s.status == 'in_progress' && otherStopped && !myStopped);

  /// Timer state for one party, for display. Deliberately distinguishes "started but the
  /// session hasn't begun" from "running": before both parties start, nobody's time is
  /// accruing, and showing a start time as "Running" was the thing that made the handshake
  /// invisible in the first place.
  TimerState timerStateFor({required bool mine}) {
    final asStudent = mine ? iAmStudent : !iAmStudent;
    if (!s.startedBy(asStudent)) return TimerState.notStarted;
    if (!s.startedBy(!asStudent)) return TimerState.awaitingOther;
    if (s.stoppedBy(asStudent)) return TimerState.stopped;
    return paused ? TimerState.paused : TimerState.running;
  }

  Phase get phase {
    final other = counterpartyName;
    switch (s.status) {
      case 'requested':
        return Phase('Requested',
            iAmTutor ? '${s.student.name} requested this session.' : 'Waiting for $other to accept your request.');
      case 'confirmed':
        if (!myStarted && !otherStarted) {
          return const Phase('Ready to start', 'When you meet, both of you start your timer to begin.');
        }
        // Says plainly that nothing is running yet. Previously this read as though the
        // session had begun, which is what made the other party's silence baffling.
        if (myStarted && !otherStarted) {
          return Phase('Waiting for $other',
              'Your timer won’t run until $other starts theirs too. They’ve been notified.');
        }
        return Phase('Start your timer', '$other has started and is waiting for you — start yours to begin.');
      case 'in_progress':
        if (myStopped && otherStopped && disputed) {
          return const Phase('Times don’t match',
              'Your logged times differ. Re-stop to adjust, or it auto-resolves to the lower time and goes to staff.');
        }
        if (!myStopped && !otherStopped) {
          return const Phase('In session', 'Your session is running. Stop your timer when you finish.');
        }
        if (myStopped && !otherStopped) {
          return Phase('Waiting for $other',
              'Your time is logged and both timers are paused. If $other doesn’t confirm, '
              'the session ends by itself and you’ll both be asked to rate it.');
        }
        return Phase('Confirm to finish',
            '$other stopped the timer, so yours is paused at the same time. Stop yours to '
            'finish — otherwise this ends automatically.');
      case 'completed':
        final mins = s.lockedMinutes != null ? ' (${s.lockedMinutes} min logged)' : '';
        if (autoEnded && !myPaymentAck) {
          return Phase('Ended automatically',
              'This session ended on its own because it wasn’t confirmed by both of you'
              '${s.lockedMinutes != null ? ', and was logged at ${s.lockedMinutes} minutes' : ''}. '
              'Confirm the payment once you’ve settled up.');
        }
        if (!myPaymentAck) return Phase('Confirm payment', 'Once you’ve settled up$mins, confirm the payment.');
        return Phase('Waiting on payment', 'Waiting for $other to confirm payment.');
      case 'closed':
        final mins = s.lockedMinutes != null ? '${s.lockedMinutes} minutes logged. ' : '';
        return Phase('Completed', '${mins}Leave a review to help others.');
      case 'stalled':
        return const Phase('Under review', 'The timers were auto-resolved to the lower time and flagged for staff.');
      case 'staff_flagged':
        return const Phase('Under review', 'This session is flagged for staff to look at.');
      case 'cancelled':
        return const Phase('Cancelled', 'This session was cancelled.');
      case 'declined':
        return const Phase('Declined', 'The tutor declined this request.');
      case 'expired':
        return const Phase('Expired', 'The request expired before it was accepted.');
      default:
        return Phase(s.status, '');
    }
  }

  List<SessionAction> get actions {
    switch (s.status) {
      case 'requested':
        return iAmTutor ? [SessionAction.accept, SessionAction.decline] : [SessionAction.cancel];
      case 'confirmed':
        return [if (!myStarted) SessionAction.startTimer, SessionAction.cancel];
      case 'in_progress':
        // Can stop if not yet stopped, or re-stop to converge a dispute.
        return (!myStopped || disputed) ? [SessionAction.stopTimer] : [];
      case 'completed':
        return myPaymentAck ? [] : [SessionAction.acknowledgePayment];
      case 'closed':
        return [SessionAction.review];
      default:
        return [];
    }
  }
}
