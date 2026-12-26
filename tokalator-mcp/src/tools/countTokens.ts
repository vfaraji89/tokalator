import { readFileSync } from 'fs';
import { z } from 'zod';
import { TokenizerService } from '../core/tokenizerService.js';
import { clip, pickModel, unknownModel, DEFAULT_MODEL_ID } from '../core/modelProfiles.js';

export const countTokensSchema = {
  text: z.string().max(5_000_000).optional().describe('Text to count tokens in'),
  file: z.string().max(4096).optional().describe('Absolute or relative file path to read and count'),
  model: z.string().max(100).optional().describe(`Claude model ID (default: ${DEFAULT_MODEL_ID})`),
};

export async function countTokens(
  input: { text?: string; file?: string; model?: string },
  tokenizer: TokenizerService,
): Promise<string> {
  const { text, file, model: modelId } = input;

  if (!text && !file) {
    return 'Error: provide either `text` or `file`.';
  }

  const model = pickModel(modelId);
  if (!model) return unknownModel(modelId);
  let content: string;
  let source: string;

  if (file) {
    try {
      content = readFileSync(file, 'utf-8');
      source = file;
    } catch (e) {
      return `Error reading file "${clip(file)}": ${(e as NodeJS.ErrnoException).code ?? 'read failed'}`;
    }
  } else {
    content = text!;
    source = '(text input)';
  }

  const tokens = tokenizer.countTokens(content);
  const chars = content.length;
  const ratio = chars > 0 ? (chars / tokens).toFixed(1) : '—';

  return [
    `Source:     ${source}`,
    `Model:      ${model.label}`,
    `Tokenizer:  ${tokenizer.getTokenizerLabel()}`,
    `Tokens:     ${tokens.toLocaleString()}`,
    `Characters: ${chars.toLocaleString()}`,
    `Ratio:      ~${ratio} chars/token`,
  ].join('\n');
}
