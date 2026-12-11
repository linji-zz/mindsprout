import type { AnswerDraft } from '../shared/types.ts';

// Read an incomplete JSON prefix. Only public answer strings are selected; strings
// containing JSON-looking keys and nested private fields cannot become UI fields.
export function readAnswerDraft(input: string): AnswerDraft | undefined {
  let cursor = input.indexOf('{');
  if (cursor < 0) return;
  const fields = new Map<string, string>();
  function string(): { text: string; complete: boolean } {
    cursor++;
    let text = '';
    while (cursor < input.length) {
      const char = input[cursor++];
      if (char === '"') return { text, complete: true };
      if (char !== '\\') { text += char; continue; }
      if (cursor >= input.length) break;
      const escape = input[cursor++];
      if (escape === 'u') {
        const hex = input.slice(cursor, cursor + 4);
        if (!/^[\da-f]{4}$/i.test(hex)) break;
        text += String.fromCharCode(parseInt(hex, 16)); cursor += 4;
      } else {
        const escaped: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
        if (!(escape in escaped)) break;
        text += escaped[escape];
      }
    }
    // Do not render half of an escaped surrogate pair.
    return { text: text.replace(/[\uD800-\uDBFF]$/, ''), complete: false };
  }
  function space() { while (/\s/.test(input[cursor] || '') && cursor < input.length) cursor++; }
  function value(path: (string | number)[], depth = 0): boolean {
    if (depth > 32) return false;
    space();
    if (input[cursor] === '"') {
      const result = string();
      const rootField = path.length === 1 && ['kind', 'title', 'notice', 'checkQuestion'].includes(String(path[0]));
      const blockField = path.length === 3 && path[0] === 'blocks' && typeof path[1] === 'number' && path[1] < 12 && ['heading', 'text'].includes(String(path[2]));
      if (rootField || blockField) fields.set(path.join('.'), result.text);
      return result.complete;
    }
    const opener = input[cursor];
    if (opener === '{' || opener === '[') {
      cursor++; space(); let index = 0;
      while (cursor < input.length && input[cursor] !== (opener === '{' ? '}' : ']')) {
        let key: string | number = index++;
        if (opener === '{') {
          if (input[cursor] !== '"') return false;
          const result = string(); if (!result.complete) return false;
          key = result.text; space(); if (input[cursor++] !== ':') return false;
        }
        if (!value([...path, key], depth + 1)) return false;
        space(); if (input[cursor] !== ',') break;
        cursor++; space();
      }
      if (input[cursor] !== (opener === '{' ? '}' : ']')) return false;
      cursor++; return true;
    }
    const start = cursor;
    while (cursor < input.length && !/[\s,}\]]/.test(input[cursor])) cursor++;
    return cursor > start && cursor < input.length;
  }
  value([]);
  if (fields.get('kind') !== 'answer') return;
  const blocks: AnswerDraft['blocks'] = [];
  for (let i = 0; i < 12; i++) {
    const heading = fields.get(`blocks.${i}.heading`), text = fields.get(`blocks.${i}.text`);
    if (heading !== undefined || text !== undefined) blocks.push({ heading: heading || '', text: text || '' });
  }
  return { title: fields.get('title') || '', blocks, notice: fields.get('notice'), checkQuestion: fields.get('checkQuestion') };
}
