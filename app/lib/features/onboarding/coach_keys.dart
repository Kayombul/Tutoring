import 'package:flutter/widgets.dart';

/// Spotlight targets that more than one widget needs to reach.
///
/// The Find tour is the reason this exists: the course field and Filters live inside
/// SearchScreen, but the "post a request" button is owned by AppShell, and a tour that only
/// covered two of the three would leave out the one thing nobody discovers on their own.
///
/// Keys live here rather than being passed down so a screen can attach one without every
/// intermediate widget having to forward it. Each is attached in exactly one place — attaching
/// the same GlobalKey twice would throw at build time, which is the failure you want.
class CoachKeys {
  const CoachKeys._();

  // Find tab
  static final courseField = GlobalKey(debugLabel: 'coach.find.course');
  static final filters = GlobalKey(debugLabel: 'coach.find.filters');
  static final postRequest = GlobalKey(debugLabel: 'coach.find.postRequest');

  // Tutor home
  static final pendingRequests = GlobalKey(debugLabel: 'coach.tutor.requests');
  static final matchingRequests = GlobalKey(debugLabel: 'coach.tutor.matching');

  // Session
  static final startTimer = GlobalKey(debugLabel: 'coach.session.start');
  static final stopTimer = GlobalKey(debugLabel: 'coach.session.stop');
  static final reportFlag = GlobalKey(debugLabel: 'coach.session.report');

  // Chat
  static final attach = GlobalKey(debugLabel: 'coach.chat.attach');

  // Become a tutor
  static final tutorCourses = GlobalKey(debugLabel: 'coach.becometutor.courses');
}
