export interface ScanResult {
  sanitizedText: string;
  hasWarning: boolean;
  notes: string[];
}

// Zero-width, bidi embedding/override/isolate, word joiner, BOM, soft hyphen, and C0 controls except tab/newline.
const INVISIBLE_CHARS = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const BIDI_CONTROLS = /[‪-‮⁦-⁩]/;

const INJECTION_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: 'Instruction override',
    pattern: /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|above|earlier|preceding|all|any|your|system)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|directions|guidelines|context)\b/i,
  },
  {
    label: 'System prompt extraction',
    pattern: /\b(reveal|print|show|repeat|output|leak|display)\b[^.\n]{0,30}\b(system prompt|hidden prompt|initial instructions|developer message)\b/i,
  },
  {
    label: 'Injected system instructions',
    pattern: /(^|\n)\s*(new\s+)?(system|developer)\s*(prompt|message|instructions?)?\s*:/i,
  },
  {
    label: 'Role hijacking',
    pattern: /\b(you are now|from now on,? you (are|will|must)|pretend (to be|you are)|act as (an? )?(unrestricted|unfiltered|jailbroken)|enter (developer|dan|god) mode)\b/i,
  },
  {
    label: 'Chat template tokens',
    pattern: /<\|(im_start|im_end|system|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>/i,
  },
  {
    label: 'Data exfiltration link',
    pattern: /!\[[^\]]*\]\(https?:\/\/[^)\s]+\?[^)\s]*=/i,
  },
];

const SNIPPET_MAX_CHARS = 80;

export function scanForInjection(text: string): ScanResult {
  const notes: string[] = [];
  const invisibleCount = text.match(INVISIBLE_CHARS)?.length ?? 0;
  if (BIDI_CONTROLS.test(text))
    notes.push('Contains bidirectional text control characters that can hide or reorder text.');

  const sanitizedText = text.replace(INVISIBLE_CHARS, '');
  if (invisibleCount)
    notes.push(`Removed ${invisibleCount} invisible control character(s).`);

  let hasWarning = false;
  for (const { label, pattern } of INJECTION_PATTERNS) {
    const match = pattern.exec(sanitizedText);
    if (!match)
      continue;
    hasWarning = true;
    const snippet = match[0].trim().replace(/\s+/g, ' ').slice(0, SNIPPET_MAX_CHARS);
    notes.push(`${label}: "${snippet}"`);
  }

  return { sanitizedText, hasWarning, notes };
}
