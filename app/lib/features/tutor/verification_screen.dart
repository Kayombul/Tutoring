import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Tutor verification (FR-3.4): upload a stamped result slip (image/PDF) + a live-photo-to-ID
/// selfie (camera) for staff review, then move the profile to 'pending'.
class VerificationScreen extends StatefulWidget {
  const VerificationScreen({super.key});
  @override
  State<VerificationScreen> createState() => _VerificationScreenState();
}

class _VerificationScreenState extends State<VerificationScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<MyTutorProfile> _future = _api.myTutorProfile();
  String? _slipKey;
  String? _photoKey;
  bool _slipBusy = false;
  bool _photoBusy = false;
  bool _submitting = false;

  static const _mimeByExt = {
    'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png',
    'webp': 'image/webp', 'pdf': 'application/pdf',
  };

  void _reload() => setState(() => _future = _api.myTutorProfile());

  Future<void> _pickSlip() async {
    setState(() => _slipBusy = true);
    try {
      final r = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
        withData: true,
      );
      final f = r?.files.single;
      if (f == null || f.bytes == null) return;
      final ext = (f.extension ?? 'png').toLowerCase();
      final key = await _api.uploadVerificationDocument(
        type: 'result_slip',
        bytes: f.bytes!,
        filename: f.name,
        contentType: _mimeByExt[ext] ?? 'application/octet-stream',
      );
      if (mounted) setState(() => _slipKey = key);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _slipBusy = false);
    }
  }

  Future<void> _pickPhoto() async {
    setState(() => _photoBusy = true);
    try {
      final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 85);
      if (x == null) return;
      final Uint8List bytes = await x.readAsBytes();
      final ext = x.name.split('.').last.toLowerCase();
      final key = await _api.uploadVerificationDocument(
        type: 'live_photo',
        bytes: bytes,
        filename: x.name,
        contentType: _mimeByExt[ext] ?? 'image/jpeg',
      );
      if (mounted) setState(() => _photoKey = key);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _photoBusy = false);
    }
  }

  Future<void> _submit() async {
    if (_slipKey == null || _photoKey == null) return;
    setState(() => _submitting = true);
    try {
      await _api.submitVerification(resultSlipRef: _slipKey!, livePhotoRef: _photoKey!);
      if (mounted) {
        showOk(context, 'Submitted for review');
        _slipKey = _photoKey = null;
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
          _docTile('Stamped result slip', 'Image or PDF — proof you passed the course',
              _slipKey != null, _slipBusy, _pickSlip),
          const SizedBox(height: 12),
          _docTile('Live photo + ID', 'A selfie matched to your student ID',
              _photoKey != null, _photoBusy, _pickPhoto),
          const SizedBox(height: 24),
          FilledButton(
            onPressed: (_slipKey != null && _photoKey != null && !_submitting) ? _submit : null,
            child: _submitting
                ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                : const Text('Submit for verification'),
          ),
        ]);
    }
  }

  Widget _docTile(String title, String subtitle, bool attached, bool busy, VoidCallback onTap) {
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: busy ? null : onTap,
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
          if (busy)
            const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2.2))
          else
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
