import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

/// Opening and saving chat attachments (URGENT_BUGS item 7).
///
/// What was broken: the app could only ever *render* an attachment, and only if it was an
/// image or plain text. A PDF, DOCX or PPT hit a dead-end dialog reading "Preview isn't
/// available for this file type yet", and there was no save/download path for anything at
/// all — not even the images that did render. So a tutor could send a past paper and the
/// student could not get at it.
///
/// The approach here is to stop trying to be a document viewer. PeerTute does not need to
/// render a .docx; the phone already has apps that do. So:
///
///   * **Open** writes the bytes to a private cache file and hands it to whatever app the
///     device already uses for that type. That covers PDF, Word and PowerPoint in one
///     step, and correctly does nothing clever for formats we could never render.
///   * **Save** goes through the system share sheet, which is what "download" means on
///     modern Android — the user picks Files, Drive, WhatsApp or anything else. There is
///     no writable public Downloads folder an app can drop a file into without either
///     the Storage Access Framework or a broad storage permission, and neither is worth
///     it here.
///
/// On web there is no filesystem: files are shared straight from memory, and share_plus's
/// `downloadFallbackEnabled` turns that into an ordinary browser download when the Web
/// Share API is unavailable.
class AttachmentActions {
  const AttachmentActions._();

  /// Strips anything that could escape the cache directory or upset the platform. The
  /// name arrives from another user's upload, so it is untrusted: a name like
  /// `../../databases/app.db` must not be able to steer the write.
  static String sanitizeFilename(String name) {
    final base = name.split(RegExp(r'[/\\]')).last.trim();
    final cleaned = base.replaceAll(RegExp(r'[\x00-\x1F<>:"|?*]'), '_');
    if (cleaned.isEmpty || cleaned == '.' || cleaned == '..') return 'attachment';
    // Keep well under the common 255-byte filename limit, preserving the extension so the
    // receiving app still recognises the type.
    if (cleaned.length <= 120) return cleaned;
    final dot = cleaned.lastIndexOf('.');
    if (dot <= 0 || cleaned.length - dot > 12) return cleaned.substring(0, 120);
    final ext = cleaned.substring(dot);
    return cleaned.substring(0, 120 - ext.length) + ext;
  }

  /// Writes [bytes] into a per-launch subdirectory of the app cache and returns the path.
  ///
  /// The subdirectory keeps two attachments that happen to share a filename from
  /// overwriting each other. Cache is the right home: the OS may reclaim it, and these are
  /// re-downloadable copies, not the user's own data.
  static Future<String> _writeToCache(Uint8List bytes, String filename) async {
    final dir = await getTemporaryDirectory();
    final scoped = Directory('${dir.path}/attachments/${DateTime.now().microsecondsSinceEpoch}');
    await scoped.create(recursive: true);
    final file = File('${scoped.path}/${sanitizeFilename(filename)}');
    await file.writeAsBytes(bytes, flush: true);
    return file.path;
  }

  /// Hands the file to the device's own viewer for its type.
  ///
  /// Returns null on success, or a human-readable reason the caller should surface. The
  /// common failure is a phone with no app installed that can open the format — a real
  /// outcome to report, not an error to swallow, and the caller should offer Save instead.
  static Future<String?> open({
    required Uint8List bytes,
    required String filename,
    required String mime,
  }) async {
    if (kIsWeb) {
      // No local file to hand off. Sharing (which falls back to a download) is the only
      // route the browser gives us, and it is what the user wanted anyway.
      await save(bytes: bytes, filename: filename, mime: mime);
      return null;
    }
    final path = await _writeToCache(bytes, filename);
    final result = await OpenFilex.open(path, type: mime);
    switch (result.type) {
      case ResultType.done:
        return null;
      case ResultType.noAppToOpen:
        return 'No app on this phone can open ${_describe(mime)} files. Try Save instead.';
      case ResultType.permissionDenied:
        return 'Permission to open the file was denied.';
      case ResultType.fileNotFound:
        return 'The file could not be read after downloading.';
      case ResultType.error:
        return result.message.isEmpty ? 'The file could not be opened.' : result.message;
    }
  }

  /// Offers the file to the system share sheet — "save to Files", "send to WhatsApp", or
  /// on web, a plain browser download.
  static Future<void> save({
    required Uint8List bytes,
    required String filename,
    required String mime,
  }) async {
    final safe = sanitizeFilename(filename);
    final file = kIsWeb
        ? XFile.fromData(bytes, name: safe, mimeType: mime)
        : XFile(await _writeToCache(bytes, safe), mimeType: mime, name: safe);
    await SharePlus.instance.share(ShareParams(
      files: [file],
      // cross_file ignores XFile.name off the web, so the sheet would otherwise show the
      // generated cache path's basename rather than the sender's filename.
      fileNameOverrides: [safe],
    ));
  }

  static String _describe(String mime) {
    if (mime == 'application/pdf') return 'PDF';
    if (mime.contains('word')) return 'Word';
    if (mime.contains('presentation') || mime.contains('powerpoint')) return 'PowerPoint';
    if (mime.startsWith('image/')) return 'image';
    return 'this type of';
  }
}
