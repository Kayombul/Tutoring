import 'dart:typed_data';
import 'api_client.dart';
import 'models.dart';
import '../features/tutor/tutor_analytics.dart';

/// Typed façade over [ApiClient] — the app's single view of the PeerTute API surface.
class PeerApi {
  PeerApi(this._api);
  final ApiClient _api;

  List<T> _list<T>(dynamic res, T Function(Map<String, dynamic>) f) =>
      (res as List).map((e) => f(e as Map<String, dynamic>)).toList();

  /// Shared shape for echoing an uploadXAttachment() result back into a send-message call.
  Map<String, dynamic>? _attachmentFields(UploadedAttachment? a) => a == null
      ? null
      : {
          'attachmentKey': a.key,
          'attachmentName': a.name,
          'attachmentMime': a.mime,
          'attachmentSize': '${a.size}',
        };

  /// Another account's avatar photo, or null if they don't have one. Any signed-in user
  /// may view any other user's avatar (see api/src/users/users.controller.ts) — unlike
  /// name/phone/email, photos are treated as public within the app.
  Future<Uint8List?> fetchUserAvatarBytes(String userId) async {
    try {
      return await _api.getBytes('/users/$userId/avatar');
    } on ApiException catch (e) {
      if (e.statusCode == 404) return null;
      rethrow;
    }
  }

  // --- academics ---
  Future<List<Ref>> universities() async => _list(await _api.get('/universities'), Ref.fromJson);
  Future<List<Ref>> schools(String uniId) async =>
      _list(await _api.get('/universities/$uniId/schools'), Ref.fromJson);
  Future<List<Ref>> programs(String schoolId) async =>
      _list(await _api.get('/schools/$schoolId/programs'), Ref.fromJson);
  Future<List<Course>> courses(String programId) async =>
      _list(await _api.get('/programs/$programId/courses'), Course.fromJson);
  Future<List<Ref>> meetupLocations(String uniId) async =>
      _list(await _api.get('/universities/$uniId/meetup-locations'), Ref.fromJson);

  Future<List<SuggestionItem>> suggestPrograms(String q) async {
    final res = await _api.get('/programs/suggest?q=${Uri.encodeQueryComponent(q)}') as Map<String, dynamic>;
    return _list(res['items'], (j) => SuggestionItem(j['id'] as String, j['name'] as String));
  }

  Future<SuggestionItem> resolveProgram(String text) async {
    final r = await _api.post('/programs/resolve', {'text': text}) as Map<String, dynamic>;
    return SuggestionItem(r['id'] as String, r['name'] as String);
  }

  Future<List<SuggestionItem>> suggestCourses(String q) async {
    final res = await _api.get('/courses/suggest?q=${Uri.encodeQueryComponent(q)}') as Map<String, dynamic>;
    return _list(res['items'], (j) => SuggestionItem(j['id'] as String, '${j['code']} · ${j['title']}'));
  }

  Future<SuggestionItem> resolveCourse(String text, {String? programId}) async {
    final body = <String, dynamic>{'text': text};
    if (programId != null) body['programId'] = programId;
    final r = await _api.post('/courses/resolve', body) as Map<String, dynamic>;
    return SuggestionItem(r['id'] as String, '${r['code']} · ${r['title']}');
  }

  // --- search ---
  Future<Paged<TutorSummary>> searchTutors({
    String? courseId,
    bool availableOnly = false,
    String? meetupLocationId,
    String? mode,
    String? experienceLevel,
    int page = 1,
  }) async {
    final params = <String, String>{'page': '$page'};
    if (courseId != null) params['courseId'] = courseId;
    if (availableOnly) params['availableOnly'] = 'true';
    if (meetupLocationId != null) params['meetupLocationId'] = meetupLocationId;
    if (mode != null) params['mode'] = mode;
    if (experienceLevel != null) params['experienceLevel'] = experienceLevel;
    final q = Uri(queryParameters: params).query;
    return Paged.fromJson(await _api.get('/tutors?$q') as Map<String, dynamic>, TutorSummary.fromJson);
  }

  Future<TutorDetail> tutor(String id) async =>
      TutorDetail.fromJson(await _api.get('/tutors/$id') as Map<String, dynamic>);

  // --- group sessions ---
  Future<Paged<GroupSessionSummary>> searchGroupSessions({
    String? courseId,
    String? universityId,
    int page = 1,
  }) async {
    final params = <String, String>{'page': '$page'};
    if (courseId != null) params['courseId'] = courseId;
    if (universityId != null) params['universityId'] = universityId;
    final q = Uri(queryParameters: params).query;
    return Paged.fromJson(
        await _api.get('/group-sessions?$q') as Map<String, dynamic>, GroupSessionSummary.fromJson);
  }

  Future<GroupSessionDetail> groupSession(String id) async =>
      GroupSessionDetail.fromJson(await _api.get('/group-sessions/$id') as Map<String, dynamic>);

  Future<GroupSessionDetail> createGroupSession({
    required String courseId,
    required String title,
    String? description,
    required String mode,
    String? meetupLocationId,
    required DateTime scheduledStartAt,
    required int durationMinutes,
    required double pricePerStudent,
    required int maxSeats,
  }) async {
    final body = <String, dynamic>{
      'courseId': courseId,
      'title': title,
      'mode': mode,
      'scheduledStartAt': scheduledStartAt.toUtc().toIso8601String(),
      'durationMinutes': durationMinutes,
      'pricePerStudent': pricePerStudent,
      'maxSeats': maxSeats,
    };
    if (description != null && description.isNotEmpty) body['description'] = description;
    if (meetupLocationId != null) body['meetupLocationId'] = meetupLocationId;
    return GroupSessionDetail.fromJson(await _api.post('/group-sessions', body) as Map<String, dynamic>);
  }

  Future<GroupSessionDetail> joinGroupSession(String id) async =>
      GroupSessionDetail.fromJson(await _api.post('/group-sessions/$id/join') as Map<String, dynamic>);

  /// Only the tutor who created it, and only while nobody has joined — the API refuses
  /// otherwise, because deleting cascades over participants, the discussion and any reviews.
  Future<void> deleteGroupSession(String id) async => _api.delete('/group-sessions/$id');

  Future<Paged<GroupSessionSummary>> myGroupSessions({required String role, int page = 1}) async {
    final q = Uri(queryParameters: {'role': role, 'page': '$page'}).query;
    return Paged.fromJson(
        await _api.get('/group-sessions/mine?$q') as Map<String, dynamic>, GroupSessionSummary.fromJson);
  }

  Future<List<GroupMessage>> groupMessages(String groupSessionId, {String? after}) async {
    final path = after == null
        ? '/group-sessions/$groupSessionId/messages'
        : '/group-sessions/$groupSessionId/messages?after=$after';
    final res = await _api.get(path) as Map<String, dynamic>;
    return _list(res['items'], GroupMessage.fromJson);
  }

  Future<GroupMessage> sendGroupMessage(String groupSessionId, String body,
          {UploadedAttachment? attachment}) async =>
      GroupMessage.fromJson(await _api.post('/group-sessions/$groupSessionId/messages', {
        'body': body,
        ...?_attachmentFields(attachment),
      }) as Map<String, dynamic>);

  Future<UploadedAttachment> uploadGroupMessageAttachment(
    String groupSessionId, {
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async =>
      UploadedAttachment.fromJson(await _api.postMultipart(
        '/group-sessions/$groupSessionId/messages/attachment',
        fileField: 'file',
        filename: filename,
        bytes: bytes,
        contentType: contentType,
      ) as Map<String, dynamic>);

  Future<Uint8List> fetchGroupMessageAttachmentBytes(String groupSessionId, String messageId) =>
      _api.getBytes('/group-sessions/$groupSessionId/messages/$messageId/attachment');

  Future<void> createGroupReview(String groupSessionId, int rating, String? comment) => _api.post(
        '/group-sessions/$groupSessionId/reviews',
        {'rating': rating, if (comment != null && comment.isNotEmpty) 'comment': comment},
      );

  // --- bookings / sessions ---
  Future<Session> createBooking({
    required String tutorId,
    required String courseId,
    String? meetupLocationId,
    String? locationNote,
    double? agreedRate,
    String? agreedPeriod,
  }) async {
    final body = <String, dynamic>{'tutorId': tutorId, 'courseId': courseId};
    if (meetupLocationId != null) body['meetupLocationId'] = meetupLocationId;
    if (locationNote != null && locationNote.isNotEmpty) body['locationNote'] = locationNote;
    if (agreedRate != null) body['agreedRate'] = agreedRate;
    if (agreedPeriod != null && agreedPeriod.isNotEmpty) body['agreedPeriod'] = agreedPeriod;
    return Session.fromJson(await _api.post('/bookings', body) as Map<String, dynamic>);
  }

  Future<Paged<Session>> sessions({String? role, String? status, int page = 1}) async {
    final params = <String, String>{'page': '$page'};
    if (role != null) params['role'] = role;
    if (status != null) params['status'] = status;
    final q = Uri(queryParameters: params).query;
    return Paged.fromJson(await _api.get('/bookings?$q') as Map<String, dynamic>, Session.fromJson);
  }

  Future<Session> session(String id) async =>
      Session.fromJson(await _api.get('/bookings/$id') as Map<String, dynamic>);

  // Lifecycle transitions — the server validates legality; we re-read the session after.
  Future<void> accept(String id) => _api.post('/bookings/$id/accept');
  Future<void> decline(String id) => _api.post('/bookings/$id/decline');
  Future<void> cancel(String id) => _api.post('/bookings/$id/cancel');
  Future<void> startTimer(String id) => _api.post('/bookings/$id/timer/start');
  Future<void> stopTimer(String id) => _api.post('/bookings/$id/timer/stop');
  Future<void> acknowledgePayment(String id) => _api.post('/bookings/$id/payment-ack');
  Future<void> setLocation(String id, {String? meetupLocationId, String? locationNote}) {
    final body = <String, dynamic>{};
    if (meetupLocationId != null) body['meetupLocationId'] = meetupLocationId;
    if (locationNote != null) body['locationNote'] = locationNote;
    return _api.put('/bookings/$id/location', body);
  }

  // --- reviews ---
  Future<void> createReview(String sessionId, int rating, String? comment) => _api.post(
        '/bookings/$sessionId/reviews',
        {'rating': rating, if (comment != null && comment.isNotEmpty) 'comment': comment},
      );
  Future<List<ReviewItem>> sessionReviews(String sessionId) async =>
      _list(await _api.get('/bookings/$sessionId/reviews'), ReviewItem.fromJson);

  // --- messages ---
  Future<List<Message>> messages(String sessionId, {String? after}) async {
    final path = after == null
        ? '/bookings/$sessionId/messages'
        : '/bookings/$sessionId/messages?after=$after';
    final res = await _api.get(path) as Map<String, dynamic>;
    return _list(res['items'], Message.fromJson);
  }

  Future<Message> sendMessage(String sessionId, String body, {UploadedAttachment? attachment}) async =>
      Message.fromJson(await _api.post('/bookings/$sessionId/messages', {
        'body': body,
        ...?_attachmentFields(attachment),
      }) as Map<String, dynamic>);

  Future<UploadedAttachment> uploadMessageAttachment(
    String sessionId, {
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async =>
      UploadedAttachment.fromJson(await _api.postMultipart(
        '/bookings/$sessionId/messages/attachment',
        fileField: 'file',
        filename: filename,
        bytes: bytes,
        contentType: contentType,
      ) as Map<String, dynamic>);

  Future<Uint8List> fetchMessageAttachmentBytes(String sessionId, String messageId) =>
      _api.getBytes('/bookings/$sessionId/messages/$messageId/attachment');

  // --- tutor: registration + profile + verification ---
  Future<void> registerTutor({
    required String universityId,
    double? defaultRate,
    int? defaultHours,
    double? onlineRate,
    String? preferredMeetupLocationId,
    String? bio,
    List<String>? courseIds,
    int? yearOfStudy,
  }) {
    final body = <String, dynamic>{'universityId': universityId};
    if (defaultRate != null) body['defaultRate'] = defaultRate;
    if (defaultHours != null) body['defaultHours'] = defaultHours;
    if (onlineRate != null) body['onlineRate'] = onlineRate;
    if (preferredMeetupLocationId != null) body['preferredMeetupLocationId'] = preferredMeetupLocationId;
    if (bio != null && bio.isNotEmpty) body['bio'] = bio;
    if (courseIds != null && courseIds.isNotEmpty) body['courseIds'] = courseIds;
    if (yearOfStudy != null) body['yearOfStudy'] = yearOfStudy;
    return _api.post('/me/tutor-registration', body);
  }

  Future<MyTutorProfile> myTutorProfile() async =>
      MyTutorProfile.fromJson(await _api.get('/me/tutor-profile') as Map<String, dynamic>);

  Future<Paged<MyReceivedReview>> myReceivedReviews({int page = 1, int pageSize = 20}) async {
    final r = await _api.get('/me/reviews?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, MyReceivedReview.fromJson);
  }

  Future<MyTutorProfile> setFeaturedReview(String? reviewId) async {
    final r = await _api.put('/me/tutor-profile', {'featuredReviewId': reviewId});
    return MyTutorProfile.fromJson(r as Map<String, dynamic>);
  }

  /// Replaces the tutor's whole set of taught courses (FR-3.2). The server swaps the set
  /// in one transaction, so a partial list here is a *replacement*, not an addition —
  /// callers must send every course the tutor still teaches.
  Future<MyTutorProfile> setSpecializations(List<String> courseIds) async {
    final r = await _api.put('/me/tutor-profile/specializations', {'courseIds': courseIds});
    return MyTutorProfile.fromJson(r as Map<String, dynamic>);
  }

  /// Partial update of the tutor's own profile — rate, session length, bio, meetup spot.
  /// Only the fields passed are changed.
  Future<MyTutorProfile> updateTutorProfile({
    double? defaultRate,
    int? defaultHours,
    double? onlineRate,
    String? preferredMeetupLocationId,
    String? bio,
    int? yearOfStudy,
  }) async {
    final body = <String, dynamic>{};
    if (defaultRate != null) body['defaultRate'] = defaultRate;
    if (defaultHours != null) body['defaultHours'] = defaultHours;
    if (onlineRate != null) body['onlineRate'] = onlineRate;
    if (preferredMeetupLocationId != null) body['preferredMeetupLocationId'] = preferredMeetupLocationId;
    if (bio != null) body['bio'] = bio;
    if (yearOfStudy != null) body['yearOfStudy'] = yearOfStudy;
    final r = await _api.put('/me/tutor-profile', body);
    return MyTutorProfile.fromJson(r as Map<String, dynamic>);
  }

  // --- reports (URGENT_BUGS item 10) ---

  /// The violation tabs the report sheet renders. Served rather than hardcoded so the list
  /// can change without shipping a build — see api/src/reports/violation-categories.ts.
  Future<List<SuggestionItem>> violationCategories() async {
    final res = await _api.get('/reports/violation-categories') as Map<String, dynamic>;
    return (res['items'] as List)
        .map((e) => SuggestionItem((e as Map<String, dynamic>)['id'] as String, e['label'] as String))
        .toList();
  }

  /// Files a report against another user.
  ///
  /// The server derives the strike weighting from [violationCategory] and snapshots the
  /// session context (who, where, how much, both parties' emails) onto the report itself,
  /// so nothing here needs to assemble that payload. The reported party is never told.
  Future<void> fileReport({
    required String targetId,
    required String violationCategory,
    required String reason,
    String? sessionId,
  }) =>
      _api.post('/reports', {
        'targetId': targetId,
        'violationCategory': violationCategory,
        // Still required by the API; the server overrides it from the category so a client
        // cannot file "harassment" under a lighter weight.
        'reportType': 'other',
        'reason': reason,
        // Null-aware entry: omitted entirely when there's no session to link.
        'sessionId': ?sessionId,
      });

  Future<void> submitVerification({required String resultSlipRef, required String livePhotoRef}) =>
      _api.post('/me/tutor-verification', {'resultSlipRef': resultSlipRef, 'livePhotoRef': livePhotoRef});

  /// Uploads one verification document (result slip or live photo); returns its storage key.
  Future<String> uploadVerificationDocument({
    required String type, // 'result_slip' | 'live_photo'
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async {
    final res = await _api.postMultipart(
      '/me/verification-documents',
      fileField: 'file',
      filename: filename,
      bytes: bytes,
      contentType: contentType,
      fields: {'type': type},
    );
    return (res as Map<String, dynamic>)['key'] as String;
  }

  // --- tutor: subscription (FR-7.6) ---
  Future<Subscription> subscription() async =>
      Subscription.fromJson(await _api.get('/me/subscription') as Map<String, dynamic>);

  Future<void> setPaymentMethod(String provider, String payerNumber) =>
      _api.put('/me/subscription/payment-method', {'provider': provider, 'payerNumber': payerNumber});

  Future<void> paySubscription() => _api.post('/me/subscription/pay');

  Future<void> setAutoRenew(bool value) => _api.put('/me/subscription/auto-renew', {'autoRenew': value});

  Future<List<PaymentTxn>> payments() async {
    final res = await _api.get('/me/subscription/payments') as Map<String, dynamic>;
    return _list(res['items'], PaymentTxn.fromJson);
  }

  // --- tutor: analytics ---
  Future<TutorAnalytics> tutorAnalytics({String range = '30d'}) async {
    final json = await _api.get('/me/tutor-analytics?range=$range') as Map<String, dynamic>;
    return TutorAnalytics.fromJson(json);
  }

  // --- tutoring requests (budget requests) ---
  Future<TutoringRequest> createTutoringRequest({
    required String courseId,
    required String description,
    required double budgetZmw,
    String? deadline,
    int? yearOfStudy,
  }) async {
    final r = await _api.post('/tutoring-requests', {
      'courseId': courseId,
      'description': description,
      'budgetZmw': budgetZmw,
      'deadline': ?deadline,
      'yearOfStudy': ?yearOfStudy,
    });
    return TutoringRequest.fromJson(r as Map<String, dynamic>);
  }

  Future<Paged<TutoringRequest>> myTutoringRequests({int page = 1, int pageSize = 20}) async {
    final r = await _api.get('/tutoring-requests/mine?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, TutoringRequest.fromJson);
  }

  Future<TutoringRequest> closeTutoringRequest(String requestId) async {
    final r = await _api.patch('/tutoring-requests/$requestId/close', {});
    return TutoringRequest.fromJson(r as Map<String, dynamic>);
  }

  Future<Paged<TutoringRequest>> matchingRequests({int page = 1, int pageSize = 20}) async {
    final r = await _api.get('/tutoring-requests/matching?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, TutoringRequest.fromJson);
  }

  Future<Paged<MyRequestInterest>> myRequestInterests({int page = 1, int pageSize = 20}) async {
    final r = await _api.get('/tutoring-requests/my-interests?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, MyRequestInterest.fromJson);
  }

  Future<Map<String, String>> expressInterest(String requestId) async {
    final r = await _api.post('/tutoring-requests/$requestId/interest', {});
    final m = r as Map<String, dynamic>;
    return {'interestId': m['interestId'] as String, 'requestId': m['requestId'] as String};
  }

  Future<List<RequestMessage>> requestMessages(String interestId) async {
    final r = await _api.get('/tutoring-requests/interests/$interestId/messages');
    return ((r as Map<String, dynamic>)['items'] as List<dynamic>)
        .map((e) => RequestMessage.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<RequestMessage> sendRequestMessage(String interestId, String body,
      {UploadedAttachment? attachment}) async {
    final r = await _api.post('/tutoring-requests/interests/$interestId/messages', {
      'body': body,
      ...?_attachmentFields(attachment),
    });
    return RequestMessage.fromJson(r as Map<String, dynamic>);
  }

  Future<UploadedAttachment> uploadRequestMessageAttachment(
    String interestId, {
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async =>
      UploadedAttachment.fromJson(await _api.postMultipart(
        '/tutoring-requests/interests/$interestId/messages/attachment',
        fileField: 'file',
        filename: filename,
        bytes: bytes,
        contentType: contentType,
      ) as Map<String, dynamic>);

  Future<Uint8List> fetchRequestMessageAttachmentBytes(String interestId, String messageId) => _api
      .getBytes('/tutoring-requests/interests/$interestId/messages/$messageId/attachment');

  Future<StudentDashboard> studentDashboard() async {
    final r = await _api.get('/me/dashboard');
    return StudentDashboard.fromJson(r as Map<String, dynamic>);
  }

  Future<NotificationsPage> listNotifications({int page = 1}) async {
    final r = await _api.get('/me/notifications?page=$page');
    return NotificationsPage.fromJson(r as Map<String, dynamic>);
  }

  Future<int> unreadNotificationCount() async {
    final r = await _api.get('/me/notifications/unread-count');
    return (r as Map<String, dynamic>)['count'] as int;
  }

  Future<void> markNotificationRead(String id) => _api.post('/me/notifications/$id/read');

  Future<void> markAllNotificationsRead() => _api.post('/me/notifications/read-all');

  Future<void> registerDeviceToken(String token, String platform) =>
      _api.post('/me/device-tokens', {'token': token, 'platform': platform});

  Future<void> unregisterDeviceToken(String token) => _api.delete('/me/device-tokens/$token');

  // --- plans & entitlements (URGENT_BUGS item 14) ---

  Future<Entitlements> fetchEntitlements() async =>
      Entitlements.fromJson(await _api.get('/me/entitlements') as Map<String, dynamic>);

  Future<PlanCatalogue> fetchPlans() async =>
      PlanCatalogue.fromJson(await _api.get('/subscriptions/plans') as Map<String, dynamic>);

  Future<PlanState> fetchPlanState() async =>
      PlanState.fromJson(await _api.get('/me/plan') as Map<String, dynamic>);

  Future<PlanState> changePlan(String tier) async =>
      PlanState.fromJson(await _api.post('/me/plan', {'tier': tier}) as Map<String, dynamic>);

  Future<PlanState> cancelPlan() async =>
      PlanState.fromJson(await _api.delete('/me/plan') as Map<String, dynamic>);

  // --- tutoring-request brief attachments (URGENT_BUGS item 14) ---

  Future<BriefAttachment> addRequestBriefAttachment(
    String requestId, {
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async =>
      BriefAttachment.fromJson(await _api.postMultipart(
        '/tutoring-requests/$requestId/attachments',
        fileField: 'file',
        filename: filename,
        bytes: bytes,
        contentType: contentType,
      ) as Map<String, dynamic>);

  Future<void> removeRequestBriefAttachment(String requestId, String attachmentId) =>
      _api.delete('/tutoring-requests/$requestId/attachments/$attachmentId');

  Future<Uint8List> fetchBriefAttachmentBytes(String requestId, String attachmentId) =>
      _api.getBytes('/tutoring-requests/$requestId/attachments/$attachmentId');
}
