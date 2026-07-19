import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import 'tutor_analytics.dart';

class TutorAnalyticsScreen extends StatefulWidget {
  const TutorAnalyticsScreen({super.key});

  @override
  State<TutorAnalyticsScreen> createState() => _TutorAnalyticsScreenState();
}

class _TutorAnalyticsScreenState extends State<TutorAnalyticsScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  String _range = '30d';
  bool _loading = true;
  String? _error;
  TutorAnalytics? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await _api.tutorAnalytics(range: _range);
      setState(() {
        _data = data;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Analytics')),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Center(
                child: SegmentedButton<String>(
                  style: SegmentedButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                  segments: const [
                    ButtonSegment(value: '7d', label: Text('7d')),
                    ButtonSegment(value: '30d', label: Text('30d')),
                    ButtonSegment(value: '90d', label: Text('90d')),
                    ButtonSegment(value: 'all', label: Text('All')),
                  ],
                  selected: {_range},
                  onSelectionChanged: (s) {
                    setState(() => _range = s.first);
                    _load();
                  },
                  showSelectedIcon: false,
                ),
              ),
              const SizedBox(height: 20),
              if (_loading) const LoadingView(),
              if (_error != null) ErrorView(_error!, onRetry: _load),
              if (!_loading && _error == null && _data != null) _buildStats(_data!),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildStats(TutorAnalytics data) {
    return GridView.count(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisCount: 2,
      mainAxisSpacing: 12,
      crossAxisSpacing: 12,
      childAspectRatio: 1.3,
      children: [
        _StatTile(label: 'Profile Views', value: '${data.profileViews}'),
        _StatTile(
          label: 'Avg. Response Time',
          value: data.respondedCount == 0
              ? 'No data yet'
              : '${data.avgResponseTimeMinutes!.toStringAsFixed(1)} min',
        ),
        _StatTile(label: 'Completed Sessions', value: '${data.completedSessions}'),
        _StatTile(
          label: 'Avg. Rating',
          value: data.reviewCount == 0 ? 'No ratings yet' : data.avgRating.toStringAsFixed(1),
          subtitle: data.reviewCount == 0 ? null : '${data.reviewCount} reviews',
        ),
      ],
    );
  }
}

class _StatTile extends StatelessWidget {
  final String label;
  final String value;
  final String? subtitle;

  const _StatTile({required this.label, required this.value, this.subtitle});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            label,
            style: TextStyle(fontSize: 12.5, color: AppColors.inkSoft, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          Text(
            value,
            style: TextStyle(fontSize: 20, color: AppColors.ink, fontWeight: FontWeight.w700),
          ),
          if (subtitle != null) ...[
            const SizedBox(height: 2),
            Text(subtitle!, style: TextStyle(fontSize: 11.5, color: AppColors.inkSoft)),
          ],
        ],
      ),
    );
  }
}
