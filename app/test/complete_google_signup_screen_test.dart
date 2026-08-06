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

  testWidgets('an empty phone field asks for a number rather than reciting the format', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
    await tester.pump();

    expect(find.text('Enter your phone number'), findsOneWidget);
  });

  testWidgets('a malformed phone number explains the format', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    await tester.enterText(find.byType(TextFormField), '12345');
    await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
    await tester.pump();

    expect(find.text('7–15 digits, optionally starting with +'), findsOneWidget);
  });

  // Separators are stripped before validation, so a number typed the way people actually
  // write one is accepted rather than bounced back (URGENT_BUGS item 4).
  testWidgets('accepts a number typed with spaces and punctuation', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    await tester.enterText(find.byType(TextFormField), '+260 97 (123)-4567');
    await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
    await tester.pump();

    expect(find.text('7–15 digits, optionally starting with +'), findsNothing);
    expect(find.text('Enter your phone number'), findsNothing);
  });
}
