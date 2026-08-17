import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'app.dart';
import 'auth/auth_service.dart';
import 'core/api_client.dart';
import 'core/config.dart';
import 'core/entitlements_controller.dart';
import 'core/peer_api.dart';
import 'router/app_router.dart';
import 'theme/theme_controller.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Which API the build actually talks to is decided at compile time by an optional
  // --dart-define, so a run against the wrong host looks identical to a broken network:
  // requests just hang until they time out. Print it once so the target is never a guess.
  if (kDebugMode) debugPrint('[PeerTute] API base URL: ${AppConfig.apiBaseUrl}');
  final prefs = await SharedPreferences.getInstance();
  final api = ApiClient(prefs);
  final peerApi = PeerApi(api);
  final auth = AuthService(api);
  final entitlements = EntitlementsController(peerApi);
  final theme = ThemeController(prefs);
  await theme.load();
  final router = createRouter(auth);

  runApp(
    MultiProvider(
      providers: [
        Provider<ApiClient>.value(value: api),
        Provider<PeerApi>.value(value: peerApi),
        ChangeNotifierProvider<AuthService>.value(value: auth),
        ChangeNotifierProvider<ThemeController>.value(value: theme),
        ChangeNotifierProvider<EntitlementsController>.value(value: entitlements),
      ],
      child: PeerTuteApp(router: router),
    ),
  );

  // Restore any existing session; the router shows a splash until this resolves.
  auth.bootstrap();
}
