class TutorAnalytics {
  final int profileViews;
  final int completedSessions;
  final double avgRating;
  final int reviewCount;
  final double? avgResponseTimeMinutes;
  final int respondedCount;

  const TutorAnalytics({
    required this.profileViews,
    required this.completedSessions,
    required this.avgRating,
    required this.reviewCount,
    required this.avgResponseTimeMinutes,
    required this.respondedCount,
  });

  factory TutorAnalytics.fromJson(Map<String, dynamic> json) {
    return TutorAnalytics(
      profileViews: json['profileViews'] as int,
      completedSessions: json['completedSessions'] as int,
      avgRating: (json['avgRating'] as num).toDouble(),
      reviewCount: json['reviewCount'] as int,
      avgResponseTimeMinutes: json['avgResponseTimeMinutes'] == null
          ? null
          : (json['avgResponseTimeMinutes'] as num).toDouble(),
      respondedCount: json['respondedCount'] as int,
    );
  }
}
