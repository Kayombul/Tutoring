import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:peertute/theme/app_theme.dart';

void main() {
  test('AppColors reflects the current brightness', () {
    AppColors.setBrightness(Brightness.light);
    expect(AppColors.teal, const Color(0xFF0E8074));
    expect(AppColors.surface, const Color(0xFFFBF9F5));

    AppColors.setBrightness(Brightness.dark);
    expect(AppColors.teal, const Color(0xFF5DCAA5));
    expect(AppColors.surface, const Color(0xFF12181A));

    AppColors.setBrightness(Brightness.light); // reset for any other test in this run
  });
}
