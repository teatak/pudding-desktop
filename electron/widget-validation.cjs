// Self-contained: this function is bundled into the guest SDK, with no host APIs.
// Describe constraints from the interface's published JSON Schema, never from
// application-specific field names or values supplied by the caller.
function formatWidgetValidationError(error, schema, input, locale = 'en') {
  if (!Array.isArray(error?.issues) || !error.issues.length) return null;
  const lang = locale === 'zh-CN' ? 'cn' : locale === 'zh-TW' ? 'tw' : ['ja', 'ko', 'es', 'de', 'fr'].includes(locale) ? locale : 'en';
  const words = {
    cn: { title: '参数错误', invalid: '项无效', more: '另有', groups: '类错误', number: '有限数值', integer: '整数', length: '长度', array: '数组', string: '字符串', boolean: '布尔值 true/false', object: '对象', allowed: '允许', exact: '恰好', unknown: '不支持的字段', fallback: '值不符合约束' },
    tw: { title: '參數錯誤', invalid: '項無效', more: '另有', groups: '類錯誤', number: '有限數值', integer: '整數', length: '長度', array: '陣列', string: '字串', boolean: '布林值 true/false', object: '物件', allowed: '允許', exact: '恰好', unknown: '不支援的欄位', fallback: '值不符合約束' },
    ja: { title: '無効なパラメーター', invalid: '無効な項目', more: 'ほかに', groups: '件のエラー', number: '有限数', integer: '整数', length: '長さ', array: '配列', string: '文字列', boolean: '真偽値 true/false', object: 'オブジェクト', allowed: '許容値', exact: '完全一致', unknown: '未対応のフィールド', fallback: '値が制約に違反しています' },
    ko: { title: '잘못된 매개변수', invalid: '잘못된 항목', more: '추가', groups: '개 오류', number: '유한수', integer: '정수', length: '길이', array: '배열', string: '문자열', boolean: '불리언 true/false', object: '객체', allowed: '허용값', exact: '정확히', unknown: '지원하지 않는 필드', fallback: '값이 제약 조건을 위반합니다' },
    es: { title: 'Parámetros no válidos', invalid: 'elementos no válidos', more: 'más', groups: 'grupos de errores adicionales', number: 'número finito', integer: 'entero', length: 'longitud', array: 'matriz', string: 'cadena', boolean: 'booleano true/false', object: 'objeto', allowed: 'valores permitidos', exact: 'exactamente', unknown: 'campos no admitidos', fallback: 'el valor no cumple la restricción' },
    de: { title: 'Ungültige Parameter', invalid: 'ungültige Elemente', more: 'zusätzlich', groups: 'weitere Fehlergruppen', number: 'endliche Zahl', integer: 'Ganzzahl', length: 'Länge', array: 'Array', string: 'Zeichenfolge', boolean: 'boolescher Wert true/false', object: 'Objekt', allowed: 'zulässig', exact: 'genau', unknown: 'nicht unterstützte Felder', fallback: 'der Wert verletzt die Einschränkung' },
    fr: { title: 'Paramètres non valides', invalid: 'éléments non valides', more: 'plus', groups: 'groupes d’erreurs supplémentaires', number: 'nombre fini', integer: 'entier', length: 'longueur', array: 'tableau', string: 'chaîne', boolean: 'booléen true/false', object: 'objet', allowed: 'valeurs autorisées', exact: 'exactement', unknown: 'champs non pris en charge', fallback: 'la valeur ne respecte pas la contrainte' },
    en: { title: 'Invalid parameters', invalid: 'invalid items', more: 'plus', groups: 'more error groups', number: 'finite number', integer: 'integer', length: 'length', array: 'array', string: 'string', boolean: 'boolean true/false', object: 'object', allowed: 'allowed', exact: 'exactly', unknown: 'unsupported fields', fallback: 'value violates the constraint' },
  }[lang];
  const short = (value, max = 160) => String(value).length > max ? String(value).slice(0, max - 1) + '…' : String(value);
  const chinese = lang === 'cn' || lang === 'tw';
  const join = chinese ? '；' : '; ';
  const pathText = parts => parts.map((part, index) => typeof part === 'number'
    ? '[' + part + ']' : /^[A-Za-z_$][\w$]*$/.test(String(part))
      ? (index ? '.' : '') + part : '[' + JSON.stringify(short(part, 60)) + ']').join('') || 'input';
  function at(value, path) {
    for (const part of path) value = value != null ? value[part] : undefined;
    return value;
  }
  function leaves(node, path, value, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 32) return [];
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
      let target = schema;
      for (const key of node.$ref.slice(2).split('/')) target = target?.[key.replace(/~1/g, '/').replace(/~0/g, '~')];
      return leaves(target, path, value, depth + 1);
    }
    const alternatives = node.oneOf || node.anyOf;
    if (alternatives) {
      // A discriminated action union must retain the selected action's bounds.
      const matching = alternatives.filter(branch => !branch.properties || !value || typeof value !== 'object' ||
        Object.entries(branch.properties).every(([key, property]) => !Object.hasOwn(property, 'const') || value[key] === property.const));
      return (matching.length ? matching : alternatives).flatMap(branch => leaves(branch, path, value, depth + 1));
    }
    if (!path.length) return [node];
    const [key, ...rest] = path;
    const child = typeof key === 'number' ? node.prefixItems?.[key] || node.items
      : node.properties && Object.hasOwn(node.properties, key) ? node.properties[key]
        : typeof node.additionalProperties === 'object' ? node.additionalProperties : null;
    return leaves(child, rest, value?.[key], depth + 1);
  }
  function range(min, max) {
    if (min !== undefined && max !== undefined) return min === max ? words.exact + ' ' + min : min + '–' + max;
    return min !== undefined ? '≥ ' + min : max !== undefined ? '≤ ' + max : '';
  }
  function constraint(issue) {
    if (issue.code === 'unrecognized_keys') return words.unknown + ': ' + (issue.keys || []).slice(0, 8).map(key => short(key, 40)).join(', ');
    if (issue.code === 'custom') return short(issue.message || words.fallback);
    const nodes = leaves(schema, issue.path || [], input);
    const choices = [...new Set(nodes.flatMap(node => node.enum || (Object.hasOwn(node, 'const') ? [node.const] : [])))];
    if (choices.length) return words.allowed + ': ' + choices.slice(0, 16).map(value => short(JSON.stringify(value), 40)).join(', ') + (choices.length > 16 ? ', …' : '');
    const descriptions = nodes.filter(node => node.type !== 'null').map(node => {
      const type = node.type;
      if (type === 'number' || type === 'integer') {
        const bounds = range(node.minimum, node.maximum);
        const exclusive = [node.exclusiveMinimum !== undefined ? '> ' + node.exclusiveMinimum : '', node.exclusiveMaximum !== undefined ? '< ' + node.exclusiveMaximum : ''].filter(Boolean).join(', ');
        const multiple = node.multipleOf !== undefined ? 'multipleOf=' + node.multipleOf : '';
        const details = [bounds, exclusive, multiple].filter(Boolean).join(', ');
        return words[type] + (details ? ' (' + details + ')' : '');
      }
      if (type === 'array' || type === 'string') {
        const bounds = type === 'array' ? range(node.minItems, node.maxItems) : range(node.minLength, node.maxLength);
        const details = [bounds ? words.length + ' ' + bounds : '', node.format ? 'format=' + node.format : '', node.pattern ? 'pattern=' + short(node.pattern, 100) : ''].filter(Boolean).join(', ');
        return words[type] + (details ? ' (' + details + ')' : '');
      }
      if (type === 'boolean' || type === 'object') return words[type];
      return '';
    }).filter(Boolean);
    if (descriptions.length) return [...new Set(descriptions)].join(' / ');
    // Schemas without detailed constraints still get a short readable error.
    return short(issue.message || words.fallback);
  }
  const groups = new Map();
  for (const issue of error.issues) {
    if (!Array.isArray(issue.path)) continue;
    const parts = [...issue.path], last = parts.at(-1);
    const indexed = typeof last === 'number';
    if (indexed) parts.pop();
    const field = pathText(parts), rule = constraint(issue), key = field + '\0' + rule;
    if (!groups.has(key)) groups.set(key, { field, rule, indices: new Set() });
    if (indexed) groups.get(key).indices.add(last);
  }
  if (!groups.size) return words.title;
  function indicesText(indices) {
    const sorted = [...indices].sort((a, b) => a - b), runs = [];
    for (let i = 0; i < sorted.length; i++) {
      const start = sorted[i];
      let end = start;
      while (sorted[i + 1] === end + 1) end = sorted[++i];
      runs.push(start === end ? String(start) : start + '–' + end);
    }
    return runs.slice(0, 12).join(',') + (runs.length > 12 ? ',…' : '');
  }
  const lines = [...groups.values()].slice(0, 6).map(({ field, rule, indices }) =>
    short(field, 180) + (indices.size ? '[' + indicesText(indices) + '] (' + indices.size + ' ' + words.invalid + ')' : '') + ': ' + short(rule, 220));
  if (groups.size > 6) lines.push(words.more + ' ' + (groups.size - 6) + ' ' + words.groups);
  const result = words.title + ': ' + lines.join(join);
  return result.length > 1600 ? result.slice(0, 1599) + '…' : result;
}

module.exports = { formatWidgetValidationError };
