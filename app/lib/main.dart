import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'app.dart';
import 'auth/auth_service.dart';
import 'core/api_client.dart';
import 'core/peer_api.dart';
import 'router/app_router.dart';
import 'theme/theme_controller.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  final api = ApiClient(prefs);
  final auth = AuthService(api);
  final theme = ThemeController(prefs);
  await theme.load();
  final router = createRouter(auth);

  runApp(
    MultiProvider(
      providers: [
        Provider<ApiClient>.value(value: api),
        Provider<PeerApi>.value(value: PeerApi(api)),
        ChangeNotifierProvider<AuthService>.value(value: auth),
        ChangeNotifierProvider<ThemeController>.value(value: theme),
      ],
      child: PeerTuteApp(router: router),
    ),
  );

  // Restore any existing session; the router shows a splash until this resolves.
  auth.bootstrap();
}
