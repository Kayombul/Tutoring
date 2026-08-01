import '../../core/models.dart';

enum SessionAction { accept, decline, cancel, startTimer, stopTimer, acknowledgePayment, review }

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
        if (myStarted && !otherStarted) return Phase('Waiting to begin', 'Waiting for $other to start their timer.');
        return Phase('Start your timer', '$other has started — start yours to begin the session.');
      case 'in_progress':
        if (myStopped && otherStopped && disputed) {
          return const Phase('Times don’t match',
              'Your logged times differ. Re-stop to adjust, or it auto-resolves to the lower time and goes to staff.');
        }
        if (!myStopped && !otherStopped) {
          return const Phase('In session', 'Your session is running. Stop your timer when you finish.');
        }
        if (myStopped && !otherStopped) return Phase('Waiting to end', 'Waiting for $other to stop their timer.');
        return Phase('Stop your timer', '$other has stopped — stop yours to end the session.');
      case 'completed':
        final mins = s.lockedMinutes != null ? ' (${s.lockedMinutes} min logged)' : '';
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
