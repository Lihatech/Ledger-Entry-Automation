import 'dart:convert';
import 'package:http/http.dart' as http;
import 'api_service.dart';

class DowntimeService {
  Future<List<Map<String, dynamic>>> fetch(DateTime from, DateTime to) async {
    final base = Uri.parse(
      '${ApiService.baseUrl}/inspections/downtime-reports/',
    );
    Uri? page = base.replace(
      queryParameters: {
        'date_from': from.toIso8601String().substring(0, 10),
        'date_to': to.toIso8601String().substring(0, 10),
      },
    );
    final visited = <String>{};
    final rows = <Map<String, dynamic>>[];
    while (page != null) {
      if (page.origin != base.origin ||
          page.path != base.path ||
          !visited.add(page.toString())) {
        throw Exception('Invalid report pagination.');
      }
      final url = page;
      final response = await ApiService.authenticatedRequest(
        (headers) => http
            .get(url, headers: headers)
            .timeout(const Duration(seconds: 30)),
      );
      _check(response);
      final data = jsonDecode(response.body);
      final list = data is List ? data : data['results'] as List;
      rows.addAll(list.map((row) => Map<String, dynamic>.from(row as Map)));
      final next = data is Map ? data['next'] : null;
      if (next == null) {
        page = null;
      } else {
        // Railway can build DRF's absolute `next` URL as http behind its
        // HTTPS proxy. Keep pagination on the already-authenticated API
        // origin instead of treating that harmless scheme difference as a
        // security failure.
        final parsed = Uri.tryParse(next.toString());
        if (parsed == null) {
          throw Exception('Invalid report pagination.');
        }
        if (parsed.hasAuthority &&
            (parsed.host != base.host || parsed.path != base.path)) {
          throw Exception('Invalid report pagination.');
        }
        page = parsed.hasAuthority
            ? base.replace(queryParameters: parsed.queryParameters)
            : base.resolve(parsed.toString());
      }
    }
    return rows;
  }

  Future<void> save(
    int id,
    Map<String, dynamic> values, {
    required bool submit,
  }) async {
    final response = await ApiService.authenticatedRequest(
      (headers) => http
          .patch(
            Uri.parse(
              '${ApiService.baseUrl}/inspections/downtime-reports/$id/',
            ),
            headers: {...headers, 'Content-Type': 'application/json'},
            body: jsonEncode({
              ...values,
              'status': submit ? 'COMPLETED' : 'PENDING',
            }),
          )
          .timeout(const Duration(seconds: 30)),
    );
    _check(response);
  }

  void _check(http.Response response) {
    if (response.statusCode == 403)
      throw Exception('Downtime access is not granted.');
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(
        'Unable to load or save downtime reports (${response.statusCode}).',
      );
    }
  }
}
