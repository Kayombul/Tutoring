import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Tutor verification (FR-3.4): submit a stamped result slip + a live-photo-to-ID selfie
/// for staff review. Real file capture/upload to object storage is a follow-up; here we
/// attach references and move the profile to 'pending'.
class VerificationScreen extends StatefulWidget {
  const VerificationScreen({super.key});
  @override
  State<VerificationScreen> createState() => _VerificationScreenState();
}

class _VerificationScreenState extends State<VerificationScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<MyTutorProfile> _future = _api.myTutorProfile();
  bool _slip = false;
  bool _photo = false;
  bool _submitting = false;

  void _reload() => setState(() => _future = _api.myTutorProfile());

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      final stamp = DateTime.now().millisecondsSinceEpoch;
      await _api.submitVerification(
        resultSlipRef: 'app-upload://result-slip/$stamp',
        livePhotoRef: 'app-upload://live-photo/$stamp',
      );
      if (mounted) {
        showOk(context, 'Submitted for review');
        _slip = _photo = false;
        _reload();
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Verification')),
      body: FutureBuilder<MyTutorProfile>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _reload);
          return _body(snap.data!.verificationState);
        },
      ),
    );
  }

  Widget _body(String state) {
    switch (state) {
      case 'approved':
        return _statusCard(Icons.verified_rounded, AppColors.ok, 'You’re verified',
            'Your profile is live and discoverable in search.');
      case 'pending':
        return _statusCard(Icons.hourglass_top_rounded, AppColors.warn, 'Under review',
            'Staff are checking your documents. You’ll be discoverable once approved.');
      default:
        return ListView(padding: const EdgeInsets.all(16), children: [
          if (state == 'rejected')
            Container(
              margin: const EdgeInsets.only(bottom: 16),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.dangerBg, borderRadius: BorderRadius.circular(14)),
              child: const Row(children: [
                Icon(Icons.info_outline_rounded, color: AppColors.danger, size: 20),
                SizedBox(width: 10),
                Expanded(child: Text('Your last submission was rejected. Please re-submit.',
                    style: TextStyle(color: AppColors.danger))),
              ]),
            ),
          const Text('Get verified to appear in search',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          const Text('Students only see verified tutors. Provide two documents for staff to review.',
              style: TextStyle(color: AppColors.inkSoft, height: 1.4)),
          const SizedBox(height: 20),
          _docTile('Stamped result slip', 'Proof you passed the course', _slip, () => setState(() => _slip = !_slip)),
          const SizedBox(height: 12),
          _docTile('Live photo + ID', 'A selfie matched to your student ID', _photo, () => setState(() => _photo = !_photo)),
          const SizedBox(height: 24),
          FilledButton(
            onPressed: (_slip && _photo && !_submitting) ? _submit : null,
            child: _submitting
                ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                : const Text('Submit for verification'),
          ),
        ]);
    }
  }

  Widget _docTile(String title, String subtitle, bool attached, VoidCallback onTap) {
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.card,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: attached ? AppColors.teal : AppColors.line, width: attached ? 1.5 : 1),
        ),
        child: Row(children: [
          Icon(attached ? Icons.check_circle_rounded : Icons.upload_file_rounded,
              color: attached ? AppColors.teal : AppColors.inkSoft),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
              Text(subtitle, style: const TextStyle(color: AppColors.inkSoft, fontSize: 13)),
            ]),
          ),
          Text(attached ? 'Attached' : 'Attach',
              style: TextStyle(color: attached ? AppColors.teal : AppColors.inkSoft, fontWeight: FontWeight.w600, fontSize: 13)),
        ]),
      ),
    );
  }

  Widget _statusCard(IconData icon, Color color, String title, String message) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(
            width: 80, height: 80,
            decoration: BoxDecoration(color: color.withValues(alpha: 0.12), shape: BoxShape.circle),
            child: Icon(icon, size: 38, color: color),
          ),
          const SizedBox(height: 20),
          Text(title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Text(message, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.inkSoft, height: 1.4)),
        ]),
      ),
    );
  }
}
