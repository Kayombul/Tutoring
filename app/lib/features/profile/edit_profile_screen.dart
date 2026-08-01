import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Edit the account's own name, phone, and avatar (the "Profile setting" ask —
/// previously the Profile tab was view-only, see PeerTute missing features.md).
class EditProfileScreen extends StatefulWidget {
  const EditProfileScreen({super.key});
  @override
  State<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends State<EditProfileScreen> {
  static const _mimeByExt = {
    'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp',
  };

  late final _nameCtrl = TextEditingController(text: _auth.user!.name);
  late final _phoneCtrl = TextEditingController(text: _auth.user!.phone);
  late final _emailCtrl = TextEditingController(text: _auth.user!.email);
  late final AuthService _auth = context.read<AuthService>();
  bool _avatarBusy = false;
  bool _saving = false;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    super.dispose();
  }

  bool get _phoneValid => RegExp(r'^\+?[0-9]{7,15}$').hasMatch(_phoneCtrl.text.trim());
  bool get _canSave => _nameCtrl.text.trim().isNotEmpty && _phoneValid && !_saving;

  Future<void> _pickAvatar() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
            leading: const Icon(Icons.photo_camera_rounded),
            title: const Text('Take photo'),
            onTap: () => Navigator.of(context).pop(ImageSource.camera),
          ),
          ListTile(
            leading: const Icon(Icons.photo_library_rounded),
            title: const Text('Choose from gallery'),
            onTap: () => Navigator.of(context).pop(ImageSource.gallery),
          ),
        ]),
      ),
    );
    if (source == null) return;

    setState(() => _avatarBusy = true);
    try {
      final x = await ImagePicker().pickImage(source: source, imageQuality: 85);
      if (x == null) return;
      final Uint8List bytes = await x.readAsBytes();
      final ext = x.name.split('.').last.toLowerCase();
      await _auth.uploadAvatar(
        bytes: bytes,
        filename: x.name,
        contentType: _mimeByExt[ext] ?? 'image/jpeg',
      );
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _avatarBusy = false);
    }
  }

  Future<void> _removeAvatar() async {
    setState(() => _avatarBusy = true);
    try {
      await _auth.removeAvatar();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _avatarBusy = false);
    }
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      await _auth.updateAccount(name: _nameCtrl.text.trim(), phone: _phoneCtrl.text.trim());
      if (mounted) {
        showOk(context, 'Profile updated');
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _auth,
      builder: (context, _) {
        final user = _auth.user!;
        return Scaffold(
          appBar: AppBar(title: const Text('Edit profile')),
          body: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Center(
                child: Stack(
                  clipBehavior: Clip.none,
                  children: [
                    InitialsAvatar(
                      user.name,
                      radius: 44,
                      avatarLoader: _auth.fetchAvatarBytes,
                      avatarKey: _auth.avatarVersion,
                    ),
                    if (_avatarBusy)
                      Positioned.fill(
                        child: CircleAvatar(
                          radius: 44,
                          backgroundColor: Colors.black.withValues(alpha: 0.35),
                          child: const SizedBox(
                            width: 22, height: 22,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          ),
                        ),
                      ),
                    Positioned(
                      right: -4, bottom: -4,
                      child: Material(
                        color: AppColors.teal,
                        shape: const CircleBorder(),
                        child: InkWell(
                          customBorder: const CircleBorder(),
                          onTap: _avatarBusy ? null : _pickAvatar,
                          child: const Padding(
                            padding: EdgeInsets.all(8),
                            child: Icon(Icons.camera_alt_rounded, size: 18, color: Colors.white),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              // Always present (not conditionally inserted) so the ListView's child count
              // never changes — letting it vary shifted every later TextField's sliver
              // index mid-rebuild and tripped a framework list-integrity assertion.
              Center(
                child: user.avatarUrl != null
                    ? TextButton(
                        onPressed: _avatarBusy ? null : _removeAvatar,
                        child: const Text('Remove photo'),
                      )
                    : const SizedBox.shrink(),
              ),
              const SizedBox(height: 20),
              TextField(
                controller: _nameCtrl,
                decoration: const InputDecoration(labelText: 'Name'),
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _phoneCtrl,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(labelText: 'Phone'),
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: 12),
              TextField(
                enabled: false,
                controller: _emailCtrl,
                decoration: const InputDecoration(labelText: 'Email'),
              ),
              const SizedBox(height: 24),
              FilledButton(
                onPressed: _canSave ? _save : null,
                child: _saving
                    ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Text('Save changes'),
              ),
            ],
          ),
        );
      },
    );
  }
}
