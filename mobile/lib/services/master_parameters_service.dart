import 'dart:convert';
import 'package:http/http.dart' as http;
import 'api_service.dart';

class MasterParametersService {
  static String get _base => ApiService.baseUrl;

  static List<Map<String, dynamic>> _extractList(dynamic decoded) {
    if (decoded is List) {
      return decoded.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    if (decoded is Map && decoded['results'] is List) {
      return (decoded['results'] as List)
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    }
    return [];
  }

  static String _extractError(http.Response res, String fallback) {
    try {
      final data = jsonDecode(res.body);
      if (data is Map) {
        if (data['error'] != null) return data['error'].toString();
        if (data['detail'] != null) return data['detail'].toString();
        if (data['message'] != null) return data['message'].toString();
        final firstVal = data.values.isNotEmpty ? data.values.first : null;
        if (firstVal is List && firstVal.isNotEmpty) return firstVal.first.toString();
        if (firstVal != null) return firstVal.toString();
      }
      if (data is List && data.isNotEmpty) return data.first.toString();
    } catch (_) {}
    return '$fallback (HTTP ${res.statusCode})';
  }

  static Future<Map<String, dynamic>> _getJson(String path) async {
    final res = await ApiService.authenticatedRequest(
      (headers) => http.get(Uri.parse('$_base$path'), headers: headers),
    );
    if (res.statusCode >= 200 && res.statusCode < 300) {
      final decoded = res.body.isNotEmpty ? jsonDecode(res.body) : {};
      return {'ok': true, 'data': decoded};
    }
    return {'ok': false, 'error': _extractError(res, 'Request failed')};
  }

  static Future<List<Map<String, dynamic>>> _getList(String path) async {
    final result = await _getJson(path);
    if (result['ok'] == true) return _extractList(result['data']);
    throw Exception(result['error'] ?? 'Failed to load data');
  }

  static Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final encoded = body != null ? jsonEncode(body) : null;
    final res = await ApiService.authenticatedRequest((headers) {
      final uri = Uri.parse('$_base$path');
      switch (method) {
        case 'POST':
          return http.post(uri, headers: headers, body: encoded);
        case 'PUT':
          return http.put(uri, headers: headers, body: encoded);
        case 'PATCH':
          return http.patch(uri, headers: headers, body: encoded);
        case 'DELETE':
          return http.delete(uri, headers: headers);
        default:
          return http.get(uri, headers: headers);
      }
    });
    if (res.statusCode >= 200 && res.statusCode < 300) {
      if (res.body.isEmpty) return {};
      final decoded = jsonDecode(res.body);
      return decoded is Map<String, dynamic> ? decoded : {'data': decoded};
    }
    throw Exception(_extractError(res, '$method failed'));
  }

  // ── Machines ────────────────────────────────────────────────────────────────
  static Future<List<Map<String, dynamic>>> getMachines() =>
      _getList('/machines/');

  static Future<Map<String, dynamic>> createMachine(Map<String, dynamic> data) =>
      _send('POST', '/machines/', body: data);

  static Future<Map<String, dynamic>> updateMachine(int id, Map<String, dynamic> data) =>
      _send('PUT', '/machines/$id/', body: data);

  static Future<void> deleteMachine(int id) async {
    await _send('DELETE', '/machines/$id/');
  }

  // ── Parts ───────────────────────────────────────────────────────────────────
  static Future<List<Map<String, dynamic>>> getParts({
    int? machineId,
    bool includeAll = true,
  }) {
    final params = <String>[];
    if (machineId != null) params.add('machine=$machineId');
    if (includeAll) params.add('include_all=true');
    final qs = params.isNotEmpty ? '?${params.join('&')}' : '';
    return _getList('/parts/$qs');
  }

  static Future<Map<String, dynamic>> createPart(Map<String, dynamic> data) =>
      _send('POST', '/parts/', body: data);

  static Future<Map<String, dynamic>> updatePart(
    String partNumber,
    Map<String, dynamic> data,
  ) =>
      _send('PUT', '/parts/${Uri.encodeComponent(partNumber)}/', body: data);

  static Future<void> deletePart(String partNumber) async {
    await _send('DELETE', '/parts/${Uri.encodeComponent(partNumber)}/');
  }

  // ── Templates / Operations ──────────────────────────────────────────────────
  static Future<List<Map<String, dynamic>>> getTemplates(
    String partNumber, {
    int? machineId,
    String type = 'all',
  }) {
    final params = <String>['type=$type'];
    if (machineId != null) params.add('machine=$machineId');
    final encodedPart = Uri.encodeComponent(partNumber);
    return _getList('/parts/$encodedPart/templates/?${params.join('&')}');
  }

  static Future<Map<String, dynamic>> createTemplate(
    String partNumber,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/${Uri.encodeComponent(partNumber)}/templates/', body: data);

  static Future<Map<String, dynamic>> updateTemplate(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('PATCH', '/parts/templates/$templateId/', body: data);

  static Future<void> deleteTemplate(int templateId) async {
    await _send('DELETE', '/parts/templates/$templateId/');
  }

  static Future<Map<String, dynamic>> publishTemplate(int templateId) =>
      _send('POST', '/parts/templates/$templateId/publish/');

  static Future<Map<String, dynamic>> submitTemplateReview(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/templates/$templateId/submit-review/', body: data);

  static Future<Map<String, dynamic>> reviewTemplate(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/templates/$templateId/review/', body: data);

  static Future<Map<String, dynamic>> approveTemplate(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/templates/$templateId/approve/', body: data);

  // ── Product Parameters ──────────────────────────────────────────────────────
  static Future<List<Map<String, dynamic>>> getParameters(int templateId) =>
      _getList('/parts/templates/$templateId/parameters/');

  static Future<Map<String, dynamic>> createParameter(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/templates/$templateId/parameters/', body: data);

  static Future<Map<String, dynamic>> bulkCreateParameters(
    int templateId,
    List<Map<String, dynamic>> parameters,
  ) =>
      _send(
        'POST',
        '/parts/templates/$templateId/parameters/bulk/',
        body: {'parameters': parameters},
      );

  static Future<Map<String, dynamic>> updateParameter(
    int paramId,
    Map<String, dynamic> data,
  ) =>
      _send('PUT', '/parts/parameters/$paramId/', body: data);

  static Future<void> deleteParameter(int paramId) async {
    await _send('DELETE', '/parts/parameters/$paramId/');
  }

  // ── Process Parameters ──────────────────────────────────────────────────────
  static Future<List<Map<String, dynamic>>> getProcessParameters(int templateId) =>
      _getList('/parts/templates/$templateId/process-parameters/');

  static Future<Map<String, dynamic>> createProcessParameter(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/templates/$templateId/process-parameters/', body: data);

  static Future<Map<String, dynamic>> updateProcessParameter(
    int paramId,
    Map<String, dynamic> data,
  ) =>
      _send('PUT', '/parts/process-parameters/$paramId/', body: data);

  static Future<void> deleteProcessParameter(int paramId) async {
    await _send('DELETE', '/parts/process-parameters/$paramId/');
  }

  // ── Document Change Requests (DCR — Form DKI/MR/F/05) ───────────────────────
  static Future<List<Map<String, dynamic>>> getTemplateDCRs(int templateId) =>
      _getList('/parts/templates/$templateId/change-requests/');

  static Future<Map<String, dynamic>> submitTemplateDCR(
    int templateId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/templates/$templateId/change-requests/', body: data);

  static Future<Map<String, dynamic>> reviewTemplateDCR(
    int dcrId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/change-requests/$dcrId/review/', body: data);

  static Future<Map<String, dynamic>> approveTemplateDCR(
    int dcrId,
    Map<String, dynamic> data,
  ) =>
      _send('POST', '/parts/change-requests/$dcrId/approve/', body: data);

  // ── Eligible Sign-off Users ─────────────────────────────────────────────────
  static Future<List<Map<String, dynamic>>> getUsers() async {
    try {
      return await _getList('/users/');
    } catch (_) {
      final raw = await ApiService.getUsers();
      return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
  }
}
