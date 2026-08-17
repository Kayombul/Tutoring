/// A minimal {id, name} reference (universities, schools, meetup locations, parties).
class Ref {
  Ref(this.id, this.name);
  final String id;
  final String name;
  factory Ref.fromJson(Map<String, dynamic> j) => Ref(j['id'] as String, j['name'] as String);
}

class Course {
  Course({required this.id, required this.code, required this.title});
  final String id;
  final String code;
  final String title;
  /// A `#`-prefixed code is a placeholder the server generated because the submitted text
  /// had no code-like token in it (see splitCourseText). Showing it would put something like
  /// "#MSXPB96 · Internet Technology" in front of the user, so the title stands alone.
  bool get hasRealCode => code.isNotEmpty && !code.startsWith('#');

  String get label => hasRealCode ? '$code · $title' : title;

  /// The shortest thing that still identifies the course, for chips and one-line rows where
  /// the full label will not fit. Falls back to the title for placeholder-coded courses.
  String get shortLabel => hasRealCode ? code : title;
  factory Course.fromJson(Map<String, dynamic> j) =>
      Course(id: j['id'] as String, code: j['code'] as String, title: j['title'] as String);
}

/// A suggestion returned by the program/course autocomplete suggest/resolve endpoints —
/// an id paired with the label to render/type. Used by shared/widgets.dart's
/// AutocompleteField.
class SuggestionItem {
  const SuggestionItem(this.id, this.label);
  final String id;
  final String label;
}

/// One community-guidelines document (URGENT_BUGS item 12).
///
/// [version] is the whole point of the record: acceptance is of a specific text, so it is
/// sent back on accept and stored server-side. Bumping it server-side puts every user back
/// through the gate.
class GuidelinesDoc {
  const GuidelinesDoc({
    required this.audience,
    required this.version,
    required this.title,
    required this.intro,
    required this.sections,
  });

  /// 'student' or 'tutor'.
  final String audience;
  final String version;
  final String title;
  final String intro;
  final List<GuidelinesSection> sections;

  factory GuidelinesDoc.fromJson(Map<String, dynamic> j) => GuidelinesDoc(
        audience: j['audience'] as String,
        version: j['version'] as String,
        title: j['title'] as String,
        intro: j['intro'] as String? ?? '',
        sections: ((j['sections'] as List?) ?? [])
            .map((e) => GuidelinesSection.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

class GuidelinesSection {
  const GuidelinesSection({required this.id, required this.title, required this.body});
  final String id;
  final String title;
  final List<String> body;

  factory GuidelinesSection.fromJson(Map<String, dynamic> j) => GuidelinesSection(
        id: j['id'] as String,
        title: j['title'] as String,
        body: ((j['body'] as List?) ?? []).map((e) => e as String).toList(),
      );
}

class Paged<T> {
  Paged({required this.items, required this.page, required this.pageSize, required this.total});
  final List<T> items;
  final int page;
  final int pageSize;
  final int total;
  factory Paged.fromJson(Map<String, dynamic> j, T Function(Map<String, dynamic>) fromJson) => Paged(
        items: (j['items'] as List).map((e) => fromJson(e as Map<String, dynamic>)).toList(),
        page: j['page'] as int? ?? 1,
        pageSize: j['pageSize'] as int? ?? 20,
        total: j['total'] as int? ?? 0,
      );
}

class TutorSummary {
  TutorSummary({
    required this.id,
    required this.name,
    this.hasProBadge = false,
    required this.university,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.bio,
    required this.averageRating,
    required this.reviewCount,
    required this.completedSessionCount,
    required this.experienceLevel,
    required this.occupied,
    this.course,
  });
  final String id;
  final String name;

  /// Tutor Pro. A badge only — Pro deliberately does not affect search ranking.
  final bool hasProBadge;
  final Ref? university;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final String? bio;
  final double averageRating;
  final int reviewCount;
  final int completedSessionCount;
  final String experienceLevel;
  final bool occupied;
  /// The course that earned this tutor a "Recommended tutors" slot on the student
  /// dashboard (`GET /me/dashboard` only — absent from the plain tutor-search response).
  final Course? course;

  factory TutorSummary.fromJson(Map<String, dynamic> j) => TutorSummary(
        id: j['id'] as String,
        name: j['name'] as String,
        hasProBadge: j['hasProBadge'] as bool? ?? false,
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
        completedSessionCount: j['completedSessionCount'] as int? ?? 0,
        experienceLevel: j['experienceLevel'] as String? ?? 'new',
        occupied: j['occupied'] as bool? ?? false,
        course: j['course'] == null ? null : Course.fromJson(j['course'] as Map<String, dynamic>),
      );
}

class GroupSessionSummary {
  GroupSessionSummary({
    required this.id,
    required this.tutor,
    required this.tutorRating,
    required this.tutorReviewCount,
    required this.course,
    required this.title,
    required this.mode,
    required this.meetupLocation,
    required this.scheduledStartAt,
    required this.durationMinutes,
    required this.pricePerStudent,
    required this.maxSeats,
    required this.seatsTaken,
    required this.status,
  });
  final String id;
  final Ref tutor;
  final double tutorRating;
  final int tutorReviewCount;
  final Course course;
  final String title;
  final String mode; // 'online' | 'in_person'
  final Ref? meetupLocation;
  final DateTime scheduledStartAt;
  final int durationMinutes;
  final double pricePerStudent;
  final int maxSeats;
  final int seatsTaken;
  final String status; // 'upcoming' | 'in_progress' | 'completed' | 'full'

  DateTime get scheduledEndAt => scheduledStartAt.add(Duration(minutes: durationMinutes));

  factory GroupSessionSummary.fromJson(Map<String, dynamic> j) => GroupSessionSummary(
        id: j['id'] as String,
        tutor: Ref((j['tutor'] as Map<String, dynamic>)['id'] as String, (j['tutor'] as Map<String, dynamic>)['name'] as String),
        tutorRating: ((j['tutor'] as Map<String, dynamic>)['averageRating'] as num?)?.toDouble() ?? 0,
        tutorReviewCount: (j['tutor'] as Map<String, dynamic>)['reviewCount'] as int? ?? 0,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        title: j['title'] as String,
        mode: j['mode'] as String,
        meetupLocation: j['meetupLocation'] == null ? null : Ref.fromJson(j['meetupLocation'] as Map<String, dynamic>),
        scheduledStartAt: DateTime.parse(j['scheduledStartAt'] as String),
        durationMinutes: j['durationMinutes'] as int,
        pricePerStudent: (j['pricePerStudent'] as num).toDouble(),
        maxSeats: j['maxSeats'] as int,
        seatsTaken: j['seatsTaken'] as int,
        status: j['status'] as String,
      );
}

class GroupSessionParticipant {
  GroupSessionParticipant({required this.id, required this.name, required this.joinedAt});
  final String id;
  final String name;
  final DateTime joinedAt;
  factory GroupSessionParticipant.fromJson(Map<String, dynamic> j) => GroupSessionParticipant(
        id: j['id'] as String,
        name: j['name'] as String,
        joinedAt: DateTime.parse(j['joinedAt'] as String),
      );
}

class GroupSessionDetail {
  GroupSessionDetail({
    required this.id,
    required this.tutor,
    required this.tutorRating,
    required this.tutorReviewCount,
    required this.course,
    required this.title,
    required this.description,
    required this.mode,
    required this.meetupLocation,
    required this.scheduledStartAt,
    required this.durationMinutes,
    required this.pricePerStudent,
    required this.maxSeats,
    required this.seatsTaken,
    required this.status,
    required this.isParticipant,
    required this.isTutor,
    required this.participants,
  });
  final String id;
  final Ref tutor;
  final double tutorRating;
  final int tutorReviewCount;
  final Course course;
  final String title;
  final String? description;
  final String mode;
  final Ref? meetupLocation;
  final DateTime scheduledStartAt;
  final int durationMinutes;
  final double pricePerStudent;
  final int maxSeats;
  final int seatsTaken;
  final String status;
  final bool isParticipant;
  final bool isTutor;
  final List<GroupSessionParticipant>? participants;

  DateTime get scheduledEndAt => scheduledStartAt.add(Duration(minutes: durationMinutes));

  factory GroupSessionDetail.fromJson(Map<String, dynamic> j) => GroupSessionDetail(
        id: j['id'] as String,
        tutor: Ref((j['tutor'] as Map<String, dynamic>)['id'] as String, (j['tutor'] as Map<String, dynamic>)['name'] as String),
        tutorRating: ((j['tutor'] as Map<String, dynamic>)['averageRating'] as num?)?.toDouble() ?? 0,
        tutorReviewCount: (j['tutor'] as Map<String, dynamic>)['reviewCount'] as int? ?? 0,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        title: j['title'] as String,
        description: j['description'] as String?,
        mode: j['mode'] as String,
        meetupLocation: j['meetupLocation'] == null ? null : Ref.fromJson(j['meetupLocation'] as Map<String, dynamic>),
        scheduledStartAt: DateTime.parse(j['scheduledStartAt'] as String),
        durationMinutes: j['durationMinutes'] as int,
        pricePerStudent: (j['pricePerStudent'] as num).toDouble(),
        maxSeats: j['maxSeats'] as int,
        seatsTaken: j['seatsTaken'] as int,
        status: j['status'] as String,
        isParticipant: j['isParticipant'] as bool? ?? false,
        isTutor: j['isTutor'] as bool? ?? false,
        participants: j['participants'] == null
            ? null
            : (j['participants'] as List).map((e) => GroupSessionParticipant.fromJson(e as Map<String, dynamic>)).toList(),
      );
}

/// Result of uploading a file to one of the three attachment upload endpoints, echoed
/// straight back into that surface's send-message call as attachmentKey/Name/Mime/Size.
class UploadedAttachment {
  UploadedAttachment({required this.key, required this.name, required this.mime, required this.size});
  final String key;
  final String name;
  final String mime;
  final int size;
  factory UploadedAttachment.fromJson(Map<String, dynamic> j) => UploadedAttachment(
        key: j['key'] as String,
        name: j['name'] as String,
        mime: j['mime'] as String,
        size: j['size'] as int,
      );
}

/// One optional file attached to a chat message — a question/solution document etc.
/// (see documentation for the input-experience-redesign-adjacent messaging work). The
/// bytes live behind that message's own `.../messages/:id/attachment` endpoint; this is
/// just the display metadata the send/list endpoints echo back.
class MessageAttachment {
  MessageAttachment({required this.name, required this.mime, required this.size});
  final String name;
  final String mime;
  final int size;
  factory MessageAttachment.fromJson(Map<String, dynamic> j) => MessageAttachment(
        name: j['name'] as String,
        mime: j['mime'] as String,
        size: j['size'] as int,
      );
}

class GroupMessage {
  GroupMessage({
    required this.id,
    required this.senderId,
    required this.senderName,
    required this.body,
    required this.attachment,
    required this.createdAt,
  });
  final String id;
  final String senderId;
  final String senderName;
  final String body;
  final MessageAttachment? attachment;
  final DateTime createdAt;
  factory GroupMessage.fromJson(Map<String, dynamic> j) => GroupMessage(
        id: j['id'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
        attachment: j['attachment'] == null
            ? null
            : MessageAttachment.fromJson(j['attachment'] as Map<String, dynamic>),
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

class ReviewItem {
  ReviewItem({required this.rating, required this.comment, required this.author, required this.createdAt});
  final int rating;
  final String? comment;
  final String author;
  final DateTime createdAt;
  factory ReviewItem.fromJson(Map<String, dynamic> j) => ReviewItem(
        rating: j['rating'] as int,
        comment: j['comment'] as String?,
        author: j['author'] as String,
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

class TutorDetail {
  TutorDetail({
    required this.id,
    required this.name,
    this.hasProBadge = false,
    required this.university,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.bio,
    required this.verificationState,
    required this.occupied,
    required this.averageRating,
    required this.reviewCount,
    required this.completedSessionCount,
    required this.experienceLevel,
    required this.specializations,
    required this.reviews,
  });
  final String id;
  final String name;

  /// Tutor Pro badge.
  final bool hasProBadge;
  final Ref? university;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final String? bio;
  final String verificationState;
  final bool occupied;
  final double averageRating;
  final int reviewCount;
  final int completedSessionCount;
  final String experienceLevel;
  final List<Course> specializations;
  final List<ReviewItem> reviews;

  factory TutorDetail.fromJson(Map<String, dynamic> j) => TutorDetail(
        id: j['id'] as String,
        name: j['name'] as String,
        hasProBadge: j['hasProBadge'] as bool? ?? false,
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        verificationState: j['verificationState'] as String? ?? 'unverified',
        occupied: j['occupied'] as bool? ?? false,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
        completedSessionCount: j['completedSessionCount'] as int? ?? 0,
        experienceLevel: j['experienceLevel'] as String? ?? 'new',
        specializations:
            (j['specializations'] as List).map((e) => Course.fromJson(e as Map<String, dynamic>)).toList(),
        reviews: (j['reviews'] as List).map((e) => ReviewItem.fromJson(e as Map<String, dynamic>)).toList(),
      );
}

/// The signed-in tutor's own profile (FR-3.x).
/// The review a tutor has chosen to feature on the Find tab (see FeaturedReview vs the
/// distinct MyReceivedReview below — that one is for the tutor's own picker list, this one
/// is just the current selection embedded in MyTutorProfile).
class FeaturedReview {
  FeaturedReview({required this.id, required this.rating, required this.comment, required this.courseLabel});
  final String id;
  final int rating;
  final String? comment;
  final String? courseLabel;

  factory FeaturedReview.fromJson(Map<String, dynamic> j) => FeaturedReview(
        id: j['id'] as String,
        rating: j['rating'] as int,
        comment: j['comment'] as String?,
        courseLabel: j['courseLabel'] as String?,
      );
}

class MyTutorProfile {
  MyTutorProfile({
    required this.university,
    required this.verificationState,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.featuredReview,
    required this.bio,
    required this.subscriptionState,
    required this.strikeCount,
    required this.noShowCount,
    required this.specializations,
    this.yearOfStudy,
  });
  final Ref? university;
  final String verificationState;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final FeaturedReview? featuredReview;
  final String? bio;
  final String subscriptionState;
  final int strikeCount;
  final int noShowCount;
  final List<Course> specializations;
  final int? yearOfStudy;

  factory MyTutorProfile.fromJson(Map<String, dynamic> j) => MyTutorProfile(
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        verificationState: j['verificationState'] as String? ?? 'unverified',
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        featuredReview: j['featuredReview'] == null ? null : FeaturedReview.fromJson(j['featuredReview'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        subscriptionState: j['subscriptionState'] as String? ?? 'trial',
        strikeCount: j['strikeCount'] as int? ?? 0,
        noShowCount: j['noShowCount'] as int? ?? 0,
        specializations:
            (j['specializations'] as List).map((e) => Course.fromJson(e as Map<String, dynamic>)).toList(),
        yearOfStudy: j['yearOfStudy'] as int?,
      );
}

class Subscription {
  Subscription({
    required this.status,
    required this.plan,
    required this.provider,
    required this.maskedNumber,
    required this.amount,
    required this.currency,
    required this.autoRenew,
    required this.renewalDate,
    required this.graceUntil,
    required this.trialEndDate,
    required this.monthlyPrice,
  });
  final String status;
  final String plan;
  final String? provider;
  final String? maskedNumber;
  final double? amount;
  final String currency;
  final bool autoRenew;
  final String? renewalDate;
  final String? graceUntil;
  final String? trialEndDate;
  final double? monthlyPrice;

  bool get hasPaymentMethod => provider != null && maskedNumber != null;

  factory Subscription.fromJson(Map<String, dynamic> j) => Subscription(
        status: j['status'] as String,
        plan: j['plan'] as String? ?? 'standard',
        provider: j['provider'] as String?,
        maskedNumber: j['maskedNumber'] as String?,
        amount: (j['amount'] as num?)?.toDouble(),
        currency: j['currency'] as String? ?? 'ZMW',
        autoRenew: j['autoRenew'] as bool? ?? true,
        renewalDate: j['renewalDate'] as String?,
        graceUntil: j['graceUntil'] as String?,
        trialEndDate: j['trialEndDate'] as String?,
        monthlyPrice: (j['monthlyPrice'] as num?)?.toDouble(),
      );
}

class PaymentTxn {
  PaymentTxn({
    required this.id,
    required this.amount,
    required this.currency,
    required this.status,
    required this.purpose,
    required this.requestedAt,
  });
  final String id;
  final double amount;
  final String currency;
  final String status;
  final String purpose;
  final DateTime requestedAt;
  factory PaymentTxn.fromJson(Map<String, dynamic> j) => PaymentTxn(
        id: j['id'] as String,
        amount: (j['amount'] as num).toDouble(),
        currency: j['currency'] as String? ?? 'ZMW',
        status: j['status'] as String,
        purpose: j['purpose'] as String,
        requestedAt: DateTime.parse(j['requestedAt'] as String),
      );
}

class Message {
  Message({
    required this.id,
    required this.senderId,
    required this.senderName,
    required this.body,
    required this.attachment,
    required this.createdAt,
  });
  final String id;
  final String senderId;
  final String senderName;
  final String body;
  final MessageAttachment? attachment;
  final DateTime createdAt;
  factory Message.fromJson(Map<String, dynamic> j) => Message(
        id: j['id'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
        attachment: j['attachment'] == null
            ? null
            : MessageAttachment.fromJson(j['attachment'] as Map<String, dynamic>),
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

/// A booking/session. The lifecycle sub-state is derived on the client from [status]
/// plus the timer/ack fields (see SessionView).
class Session {
  Session({
    required this.id,
    required this.student,
    required this.tutor,
    required this.course,
    required this.meetupLocation,
    required this.locationNote,
    required this.agreedRate,
    required this.agreedPeriod,
    required this.status,
    required this.studentTimerStart,
    required this.studentTimerEnd,
    required this.tutorTimerStart,
    required this.tutorTimerEnd,
    required this.timerAgreement,
    required this.paymentAckStudent,
    required this.paymentAckTutor,
    required this.lockedMinutes,
    required this.createdAt,
    this.autoEndedAt,
  });

  final String id;
  final Ref student;
  final Ref tutor;
  final Course course;
  final Ref? meetupLocation;
  final String? locationNote;
  final double? agreedRate;
  final String? agreedPeriod;
  final String status;
  final DateTime? studentTimerStart;
  final DateTime? studentTimerEnd;
  final DateTime? tutorTimerStart;
  final DateTime? tutorTimerEnd;
  final String timerAgreement;
  final bool paymentAckStudent;
  final bool paymentAckTutor;
  final int? lockedMinutes;
  final DateTime createdAt;

  /// Non-null when the server ended this session because one party stopped the timer and
  /// the other never confirmed (URGENT_BUGS item 9). Distinguishes an automatic finish from
  /// a mutual one, which the outcome copy needs so it doesn't imply agreement.
  final DateTime? autoEndedAt;

  // --- timer sub-state (URGENT_BUGS items 8 and 9) ---
  //
  // Derived rather than stored. The server keeps four timestamps and lets the client work
  // out which of them mean "running", "waiting on you" or "waiting on them"; adding a
  // status field for it would be a second source of truth for the same four columns.

  bool startedBy(bool asStudent) =>
      (asStudent ? studentTimerStart : tutorTimerStart) != null;

  bool stoppedBy(bool asStudent) => (asStudent ? studentTimerEnd : tutorTimerEnd) != null;

  /// This party has started, the other has not — their timer isn't running yet.
  bool awaitingOtherStart(bool asStudent) => startedBy(asStudent) && !startedBy(!asStudent);

  /// The other party has started and is waiting on this one.
  bool awaitingMyStart(bool asStudent) => startedBy(!asStudent) && !startedBy(asStudent);

  /// Exactly one side has stopped, so the clock is pinned and the session is unresolved.
  bool get stopPending =>
      status == 'in_progress' && (studentTimerEnd == null) != (tutorTimerEnd == null);

  /// When the clock stopped counting: the first stop if there is one, otherwise still running.
  /// This is what makes "the other party's timer is paused" true without a paused flag —
  /// both sides render elapsed time up to this instant and no further.
  DateTime? get pausedAt {
    final ends = [studentTimerEnd, tutorTimerEnd].whereType<DateTime>().toList();
    if (ends.isEmpty) return null;
    ends.sort();
    return ends.first;
  }

  /// When the session actually became live — the later of the two starts, since neither
  /// timer runs until both parties have started.
  DateTime? get effectiveStart {
    final starts = [studentTimerStart, tutorTimerStart].whereType<DateTime>().toList();
    if (starts.length < 2) return null;
    starts.sort();
    return starts.last;
  }

  /// Elapsed session time as of [now], frozen at [pausedAt] once either party stops.
  Duration elapsed(DateTime now) {
    final start = effectiveStart;
    if (start == null) return Duration.zero;
    final end = pausedAt ?? now;
    final d = end.difference(start);
    return d.isNegative ? Duration.zero : d;
  }

  static DateTime? _dt(dynamic v) => v == null ? null : DateTime.parse(v as String);

  factory Session.fromJson(Map<String, dynamic> j) => Session(
        id: j['id'] as String,
        student: Ref.fromJson(j['student'] as Map<String, dynamic>),
        tutor: Ref.fromJson(j['tutor'] as Map<String, dynamic>),
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        meetupLocation:
            j['meetupLocation'] == null ? null : Ref.fromJson(j['meetupLocation'] as Map<String, dynamic>),
        locationNote: j['locationNote'] as String?,
        agreedRate: (j['agreedRate'] as num?)?.toDouble(),
        agreedPeriod: j['agreedPeriod'] as String?,
        status: j['status'] as String,
        studentTimerStart: _dt(j['studentTimerStart']),
        studentTimerEnd: _dt(j['studentTimerEnd']),
        tutorTimerStart: _dt(j['tutorTimerStart']),
        tutorTimerEnd: _dt(j['tutorTimerEnd']),
        timerAgreement: j['timerAgreement'] as String? ?? 'pending',
        paymentAckStudent: j['paymentAckStudent'] as bool? ?? false,
        paymentAckTutor: j['paymentAckTutor'] as bool? ?? false,
        lockedMinutes: j['lockedMinutes'] as int?,
        createdAt: DateTime.parse(j['createdAt'] as String),
        autoEndedAt: _dt(j['autoEndedAt']),
      );
}

/// Deliberately its own small shape, not a reused TutorSummary — the backend's
/// interested-tutor payload only has id/name/averageRating/reviewCount, and TutorSummary's
/// other fields (experienceLevel, occupied, etc.) would silently default to misleading
/// values ('new', false) rather than erroring if shoehorned through TutorSummary.fromJson.
class InterestedTutorInfo {
  InterestedTutorInfo({required this.id, required this.name, required this.averageRating, required this.reviewCount});
  final String id;
  final String name;
  final double averageRating;
  final int reviewCount;

  factory InterestedTutorInfo.fromJson(Map<String, dynamic> j) => InterestedTutorInfo(
        id: j['id'] as String,
        name: j['name'] as String,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
      );
}

class InterestedTutor {
  InterestedTutor({required this.interestId, required this.tutor});
  final String interestId;
  final InterestedTutorInfo tutor;

  factory InterestedTutor.fromJson(Map<String, dynamic> j) => InterestedTutor(
        interestId: j['interestId'] as String,
        tutor: InterestedTutorInfo.fromJson(j['tutor'] as Map<String, dynamic>),
      );
}

class TutoringRequest {
  TutoringRequest({
    required this.id,
    required this.course,
    required this.description,
    required this.budgetZmw,
    required this.deadline,
    required this.closedAt,
    required this.createdAt,
    required this.interestedTutors,
    this.attachments = const [],
    this.alreadyInterested = false,
    this.yearOfStudy,
  });

  final String id;
  final Course course;
  final String description;
  final double budgetZmw;
  final String? deadline;
  final String? closedAt;
  final String createdAt;
  final List<InterestedTutor> interestedTutors;

  /// Metadata only. Whether the bytes can be fetched is a separate, tier-gated call: the
  /// student always may, a tutor needs Pro. Listing them for everyone is deliberate — a
  /// Standard tutor should be able to see that a brief HAS an assignment sheet.
  final List<BriefAttachment> attachments;
  final bool alreadyInterested;
  final int? yearOfStudy;

  bool get isOpen => closedAt == null;

  factory TutoringRequest.fromJson(Map<String, dynamic> j) => TutoringRequest(
        id: j['id'] as String,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        attachments: ((j['attachments'] as List?) ?? const [])
            .map((e) => BriefAttachment.fromJson(e as Map<String, dynamic>))
            .toList(),
        description: j['description'] as String,
        budgetZmw: (j['budgetZmw'] as num).toDouble(),
        deadline: j['deadline'] as String?,
        closedAt: j['closedAt'] as String?,
        createdAt: j['createdAt'] as String,
        interestedTutors: (j['interestedTutors'] as List<dynamic>? ?? [])
            .map((e) => InterestedTutor.fromJson(e as Map<String, dynamic>))
            .toList(),
        yearOfStudy: j['yearOfStudy'] as int?,
        alreadyInterested: j['alreadyInterested'] as bool? ?? false,
      );
}

/// A tutor's own request-interest thread — any request state (open or closed), unlike
/// the `matching` feed which only surfaces open requests. See PeerApi.myRequestInterests.
class MyRequestInterestRequest {
  MyRequestInterestRequest({required this.id, required this.course, required this.budgetZmw, required this.isOpen});
  final String id;
  final Course course;
  final double budgetZmw;
  final bool isOpen;

  factory MyRequestInterestRequest.fromJson(Map<String, dynamic> j) => MyRequestInterestRequest(
        id: j['id'] as String,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        budgetZmw: (j['budgetZmw'] as num).toDouble(),
        isOpen: j['isOpen'] as bool,
      );
}

class MyRequestInterest {
  MyRequestInterest({required this.interestId, required this.request, required this.student, required this.createdAt});
  final String interestId;
  final MyRequestInterestRequest request;
  final Ref student;
  final DateTime createdAt;

  factory MyRequestInterest.fromJson(Map<String, dynamic> j) => MyRequestInterest(
        interestId: j['interestId'] as String,
        request: MyRequestInterestRequest.fromJson(j['request'] as Map<String, dynamic>),
        student: Ref.fromJson(j['student'] as Map<String, dynamic>),
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

class RequestMessage {
  RequestMessage({
    required this.id,
    required this.interestId,
    required this.senderId,
    required this.senderName,
    required this.body,
    required this.attachment,
    required this.createdAt,
  });

  final String id;
  final String interestId;
  final String senderId;
  final String senderName;
  final String body;
  final MessageAttachment? attachment;
  final String createdAt;

  factory RequestMessage.fromJson(Map<String, dynamic> j) => RequestMessage(
        id: j['id'] as String,
        interestId: j['interestId'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
        attachment: j['attachment'] == null
            ? null
            : MessageAttachment.fromJson(j['attachment'] as Map<String, dynamic>),
        createdAt: j['createdAt'] as String,
      );
}

class TrendingCourse {
  TrendingCourse({required this.course, required this.sessionCount});
  final Course course;
  final int sessionCount;

  factory TrendingCourse.fromJson(Map<String, dynamic> j) => TrendingCourse(
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        sessionCount: j['sessionCount'] as int,
      );
}

class Testimonial {
  Testimonial({required this.rating, required this.comment, required this.tutorName, required this.courseTitle});
  final int rating;
  final String comment;
  final String tutorName;
  final String? courseTitle;

  factory Testimonial.fromJson(Map<String, dynamic> j) => Testimonial(
        rating: j['rating'] as int,
        comment: j['comment'] as String,
        tutorName: j['tutorName'] as String,
        courseTitle: j['courseTitle'] as String?,
      );
}

class StudentDashboard {
  StudentDashboard({
    required this.university,
    required this.recommendedTutors,
    required this.upcomingGroupSessions,
    required this.trendingCourses,
    required this.testimonials,
  });

  final Ref? university;
  final List<TutorSummary> recommendedTutors;
  final List<GroupSessionSummary> upcomingGroupSessions;
  final List<TrendingCourse> trendingCourses;
  final List<Testimonial> testimonials;

  factory StudentDashboard.fromJson(Map<String, dynamic> j) => StudentDashboard(
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        recommendedTutors: (j['recommendedTutors'] as List<dynamic>)
            .map((e) => TutorSummary.fromJson(e as Map<String, dynamic>))
            .toList(),
        upcomingGroupSessions: (j['upcomingGroupSessions'] as List<dynamic>)
            .map((e) => GroupSessionSummary.fromJson(e as Map<String, dynamic>))
            .toList(),
        trendingCourses: (j['trendingCourses'] as List<dynamic>)
            .map((e) => TrendingCourse.fromJson(e as Map<String, dynamic>))
            .toList(),
        testimonials: (j['testimonials'] as List<dynamic>)
            .map((e) => Testimonial.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

/// A review the current tutor has received, for the testimonial picker
/// (`GET /me/reviews`) — distinct from [ReviewItem] (used for a tutor's public review
/// list on their detail screen), which carries no `id` and can't be used to submit
/// `featuredReviewId`.
class MyReceivedReview {
  MyReceivedReview({
    required this.id,
    required this.rating,
    required this.comment,
    required this.courseLabel,
    required this.createdAt,
  });
  final String id;
  final int rating;
  final String? comment;
  final String? courseLabel;
  final DateTime createdAt;

  factory MyReceivedReview.fromJson(Map<String, dynamic> j) {
    final course = j['course'] as Map<String, dynamic>?;
    return MyReceivedReview(
      id: j['id'] as String,
      rating: j['rating'] as int,
      comment: j['comment'] as String?,
      courseLabel: course == null ? null : '${course['code']} · ${course['title']}',
      createdAt: DateTime.parse(j['createdAt'] as String),
    );
  }
}

/// One row in the user's notification list (`GET /me/notifications`).
class NotificationItem {
  NotificationItem({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.data,
    required this.read,
    required this.createdAt,
  });
  final String id;
  final String type;
  final String title;
  final String body;
  final Map<String, String>? data;
  final bool read;
  final DateTime createdAt;

  factory NotificationItem.fromJson(Map<String, dynamic> j) => NotificationItem(
        id: j['id'] as String,
        type: j['type'] as String,
        title: j['title'] as String,
        body: j['body'] as String,
        data: (j['data'] as Map<String, dynamic>?)?.map((k, v) => MapEntry(k, v.toString())),
        read: j['read'] as bool,
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

/// A page of notifications plus the account's total unread count
/// (`GET /me/notifications` — unlike [Paged], this response also carries `unreadCount`
/// for the AppShell badge, so it gets its own wrapper rather than reusing `Paged<T>`).
class NotificationsPage {
  NotificationsPage({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.total,
    required this.unreadCount,
  });
  final List<NotificationItem> items;
  final int page;
  final int pageSize;
  final int total;
  final int unreadCount;

  factory NotificationsPage.fromJson(Map<String, dynamic> j) => NotificationsPage(
        items: (j['items'] as List<dynamic>)
            .map((e) => NotificationItem.fromJson(e as Map<String, dynamic>))
            .toList(),
        page: j['page'] as int? ?? 1,
        pageSize: j['pageSize'] as int? ?? 20,
        total: j['total'] as int? ?? 0,
        unreadCount: j['unreadCount'] as int? ?? 0,
      );
}

/// What the signed-in account is allowed to do, resolved server-side from their plan.
///
/// The app renders gates from this rather than checking a tier name, so the limits can move
/// without an app release — a build from months ago still gates correctly.
class Entitlements {
  Entitlements({
    required this.tier,
    required this.attachmentMaxBytes,
    required this.attachmentMimeAllowlist,
    required this.attachmentsPerThreadPerDay,
    required this.canAttachToRequests,
    required this.canPreviewRequestAttachments,
    required this.canUseAdvancedRequestFilters,
    required this.hasProBadge,
  });

  final String tier;
  final int attachmentMaxBytes;
  final List<String> attachmentMimeAllowlist;

  /// null means unmetered.
  final int? attachmentsPerThreadPerDay;

  /// Attach files to a tutoring-request brief. Paid-only — unlike chat attachments, which
  /// stay partly free, this capability did not exist before tiers, so gating it takes
  /// nothing away from anyone.
  final bool canAttachToRequests;
  final bool canPreviewRequestAttachments;
  final bool canUseAdvancedRequestFilters;
  final bool hasProBadge;

  bool get isFree => tier == 'free';

  /// File extensions the picker should offer, derived from the MIME allowlist so the picker
  /// and the server can never disagree about what is accepted.
  List<String> get allowedExtensions {
    const byMime = {
      'image/jpeg': ['jpg', 'jpeg'],
      'image/png': ['png'],
      'image/webp': ['webp'],
      'application/pdf': ['pdf'],
      'application/msword': ['doc'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
      'application/vnd.ms-powerpoint': ['ppt'],
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
      'text/plain': ['txt'],
    };
    return [
      for (final m in attachmentMimeAllowlist) ...(byMime[m] ?? const <String>[]),
    ];
  }

  /// Everything the free tier resolves to, for use before the first fetch completes or when
  /// the request fails. Deliberately the *most* restrictive real tier rather than an
  /// unlimited default: a wrong guess here would let someone pick a file the server then
  /// rejects, which is a worse experience than briefly offering fewer types.
  static final Entitlements fallbackFree = Entitlements(
    tier: 'free',
    attachmentMaxBytes: 2 * 1024 * 1024,
    attachmentMimeAllowlist: const [
      'image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain',
    ],
    attachmentsPerThreadPerDay: 5,
    canAttachToRequests: false,
    canPreviewRequestAttachments: false,
    canUseAdvancedRequestFilters: false,
    hasProBadge: false,
  );

  factory Entitlements.fromJson(Map<String, dynamic> j) => Entitlements(
        tier: j['tier'] as String,
        attachmentMaxBytes: (j['attachmentMaxBytes'] as num).toInt(),
        attachmentMimeAllowlist:
            (j['attachmentMimeAllowlist'] as List).map((e) => e as String).toList(),
        attachmentsPerThreadPerDay: (j['attachmentsPerThreadPerDay'] as num?)?.toInt(),
        canAttachToRequests: j['canAttachToRequests'] as bool? ?? false,
        canPreviewRequestAttachments: j['canPreviewRequestAttachments'] as bool? ?? false,
        canUseAdvancedRequestFilters: j['canUseAdvancedRequestFilters'] as bool? ?? false,
        hasProBadge: j['hasProBadge'] as bool? ?? false,
      );
}

/// One buyable plan, as offered by GET /subscriptions/plans.
class PlanOption {
  PlanOption({
    required this.tier,
    required this.price,
    required this.available,
    required this.entitlements,
  });

  final String tier;
  final double? price;

  /// False when the server has no price configured for the tier. Shown as unavailable
  /// rather than as a buy button that fails the moment it is pressed.
  final bool available;
  final Entitlements entitlements;

  factory PlanOption.fromJson(Map<String, dynamic> j) => PlanOption(
        tier: j['tier'] as String,
        price: (j['price'] as num?)?.toDouble(),
        available: j['available'] as bool? ?? false,
        // The plan list embeds the entitlements each tier grants but not its own name, so
        // the tier is threaded in to keep the model self-describing.
        entitlements: Entitlements.fromJson({
          ...j['entitlements'] as Map<String, dynamic>,
          'tier': j['tier'],
        }),
      );
}

/// The plan picker's view of what the account may buy and what it holds now.
class PlanCatalogue {
  PlanCatalogue({
    required this.currentTier,
    required this.currentStatus,
    required this.currency,
    required this.plans,
  });

  final String currentTier;
  final String? currentStatus;
  final String currency;
  final List<PlanOption> plans;

  factory PlanCatalogue.fromJson(Map<String, dynamic> j) => PlanCatalogue(
        currentTier: j['currentTier'] as String,
        currentStatus: j['currentStatus'] as String?,
        currency: j['currency'] as String? ?? 'ZMW',
        plans: (j['plans'] as List)
            .map((e) => PlanOption.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

/// Role-agnostic current-plan state (GET /me/plan) — readable by students, unlike
/// [Subscription], which is the tutor billing screen.
class PlanState {
  PlanState({
    required this.tier,
    required this.status,
    required this.autoRenew,
    required this.renewalDate,
    required this.price,
    required this.currency,
    required this.hasPaymentMethod,
  });

  final String tier;
  final String? status;
  final bool autoRenew;
  final String? renewalDate;
  final double? price;
  final String currency;
  final bool hasPaymentMethod;

  bool get isFree => tier == 'free';

  factory PlanState.fromJson(Map<String, dynamic> j) => PlanState(
        tier: j['tier'] as String,
        status: j['status'] as String?,
        autoRenew: j['autoRenew'] as bool? ?? false,
        renewalDate: j['renewalDate'] as String?,
        price: (j['price'] as num?)?.toDouble(),
        currency: j['currency'] as String? ?? 'ZMW',
        hasPaymentMethod: j['hasPaymentMethod'] as bool? ?? false,
      );
}

/// One file attached to a tutoring-request brief.
class BriefAttachment {
  BriefAttachment({required this.id, required this.name, required this.mime, required this.size});

  final String id;
  final String name;
  final String mime;
  final int size;

  factory BriefAttachment.fromJson(Map<String, dynamic> j) => BriefAttachment(
        id: j['id'] as String,
        name: j['name'] as String,
        mime: j['mime'] as String,
        size: (j['size'] as num).toInt(),
      );
}
