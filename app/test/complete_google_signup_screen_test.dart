// app/test/complete_google_signup_screen_test.dart
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:peertute/auth/screens/complete_google_signup_screen.dart';

void main() {
  testWidgets('renders a phone field and a Continue button', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    expect(find.text('One more thing'), findsOneWidget);
    expect(find.byType(TextFormField), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Continue'), findsOneWidget);
  });

  testWidgets('validates the phone field before submitting', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
    await tester.pump();

    expect(find.text('7–15 digits, optional +'), findsOneWidget);
  });
}
