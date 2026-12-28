import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/app_language.dart';

/// For application-owned copy only; record values continue to use Text.
class LocalizedText extends Text {
  const LocalizedText(super.data, {super.key, super.style, super.strutStyle,
    super.textAlign, super.textDirection, super.locale, super.softWrap,
    super.overflow, super.textScaleFactor, super.textScaler, super.maxLines,
    super.semanticsLabel, super.textWidthBasis, super.textHeightBehavior,
    super.selectionColor});

  @override
  Widget build(BuildContext context) {
    final language = context.watch<AppLanguage>();
    return Text(language.translate(data!), style: style, strutStyle: strutStyle,
      textAlign: textAlign, textDirection: textDirection, locale: locale,
      softWrap: softWrap, overflow: overflow, textScaler: textScaler,
      maxLines: maxLines, semanticsLabel: semanticsLabel,
      textWidthBasis: textWidthBasis, textHeightBehavior: textHeightBehavior,
      selectionColor: selectionColor);
  }
}
