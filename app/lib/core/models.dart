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
  String get label => '$code · $title';
  factory Course.fromJson(Map<String, dynamic> j) =>
      Course(id: j['id'] as String, code: j['code'] as String, title: j['title'] as String);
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
  });
  final String id;
  final String name;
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

  factory TutorSummary.fromJson(Map<String, dynamic> j) => TutorSummary(
        id: j['id'] as String,
        name: j['name'] as String,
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

class GroupMessage {
  GroupMessage({
    required this.id,
    required this.senderId,
    required this.senderName,
    required this.body,
    required this.createdAt,
  });
  final String id;
  final String senderId;
  final String senderName;
  final String body;
  final DateTime createdAt;
  factory GroupMessage.fromJson(Map<String, dynamic> j) => GroupMessage(
        id: j['id'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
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
class MyTutorProfile {
  MyTutorProfile({
    required this.university,
    required this.verificationState,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.bio,
    required this.subscriptionState,
    required this.strikeCount,
    required this.noShowCount,
    required this.specializations,
  });
  final Ref? university;
  final String verificationState;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final String? bio;
  final String subscriptionState;
  final int strikeCount;
  final int noShowCount;
  final List<Course> specializations;

  factory MyTutorProfile.fromJson(Map<String, dynamic> j) => MyTutorProfile(
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        verificationState: j['verificationState'] as String? ?? 'unverified',
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        subscriptionState: j['subscriptionState'] as String? ?? 'trial',
        strikeCount: j['strikeCount'] as int? ?? 0,
        noShowCount: j['noShowCount'] as int? ?? 0,
        specializations:
            (j['specializations'] as List).map((e) => Course.fromJson(e as Map<String, dynamic>)).toList(),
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
    required this.createdAt,
  });
  final String id;
  final String senderId;
  final String senderName;
  final String body;
  final DateTime createdAt;
  factory Message.fromJson(Map<String, dynamic> j) => Message(
        id: j['id'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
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
      );
}
