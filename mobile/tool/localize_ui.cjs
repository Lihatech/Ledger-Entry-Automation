// Mechanical migration: only literal, application-owned copy is eligible.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const catalog = fs.readFileSync(path.join(root, 'lib/services/marathi_ui.dart'), 'utf8') + fs.readFileSync(path.join(root, 'lib/services/app_language.dart'), 'utf8');
const keys = new Set([...catalog.matchAll(/'((?:[^'\\]|\\.)*)'\s*:/g)].map(x => x[1]));
const prefixCatalog = fs.readFileSync(path.join(root, 'lib/services/marathi_ui.dart'), 'utf8').split('const marathiUiPrefixes')[1];
const prefixes = [...prefixCatalog.matchAll(/'((?:[^'\\]|\\.)*)'\s*:/g)].map(x => x[1]);
let count = 0;
function visit(dir) {
  for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { visit(file); continue; }
    if (!file.endsWith('.dart') || file.endsWith('localized_text.dart')) continue;
    let source = fs.readFileSync(file, 'utf8');
    let changed = false;
    source = source.replace(/\bText\(\s*'((?:[^'\\]|\\.)*)'/g, (match, value) => {
      if (!keys.has(value) && !prefixes.some(prefix => value.startsWith(prefix))) return match;
      count++; changed = true;
      return match.replace(/^Text/, 'LocalizedText');
    });
    source = source.replace(/\blabelText:\s*'((?:[^'\\]|\\.)*)'/g, (match, value) => {
      if (value.includes('$') || !keys.has(value)) return match;
      count++; changed = true;
      return `label: LocalizedText('${value}')`;
    });
    source = source.replace(/\bhintText:\s*'((?:[^'\\]|\\.)*)'/g, (match, value) => {
      if (value.includes('$') || !keys.has(value)) return match;
      count++; changed = true;
      return `hint: LocalizedText('${value}')`;
    });
    if (changed) {
      let relative = path.relative(path.dirname(file), path.join(root, 'lib/widgets/localized_text.dart')).replaceAll('\\','/');
      if (!source.includes(`import '${relative}';`)) source = `import '${relative}';\n` + source;
      fs.writeFileSync(file, source);
    }
  }
}
visit(path.join(root,'lib/screens'));
visit(path.join(root,'lib/widgets'));
console.log(`Migrated ${count} application text widgets; dynamic record widgets untouched.`);
