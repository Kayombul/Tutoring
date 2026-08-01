class AppUser {
  AppUser({
    required this.id,
    required this.email,
    required this.name,
    required this.phone,
    required this.isStudent,
    required this.isTutor,
    required this.isBanned,
    this.avatarUrl,
  });

  final String id;
  final String email;
  final String name;
  final String phone;
  final bool isStudent;
  final bool isTutor;
  final bool isBanned;
  final String? avatarUrl;

  factory AppUser.fromJson(Map<String, dynamic> json) => AppUser(
        id: json['id'] as String,
        email: json['email'] as String? ?? '',
        name: json['name'] as String,
        phone: json['phone'] as String? ?? '',
        isStudent: json['isStudent'] as bool? ?? false,
        isTutor: json['isTutor'] as bool? ?? false,
        isBanned: json['isBanned'] as bool? ?? false,
        avatarUrl: json['avatarUrl'] as String?,
      );

  AppUser copyWith({bool? isTutor}) => AppUser(
        id: id,
        email: email,
        name: name,
        phone: phone,
        isStudent: isStudent,
        isTutor: isTutor ?? this.isTutor,
        isBanned: isBanned,
        avatarUrl: avatarUrl,
      );
}

enum AppRole { student, tutor }
