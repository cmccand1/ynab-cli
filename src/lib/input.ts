import { readFileSync } from 'node:fs';
import { YnabCliError } from './errors.js';

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

/** Files saved as "UTF-8 with BOM" start with U+FEFF, which JSON.parse refuses. */
function withoutByteOrderMark(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Help text shared by every option that takes JSON. */
export const JSON_INPUT_HELP = 'Pass JSON inline, @file to read a file, or - to read stdin';

/**
 * Read the text of a JSON option: inline, from a file (`@path`) or from stdin (`-`).
 * Large batches do not survive shell quoting, so every JSON option accepts all three.
 */
export async function readInputText(value: string, flag: string): Promise<string> {
  if (value === '-') {
    if (process.stdin.isTTY) {
      throw new YnabCliError(
        `${flag} - reads JSON from stdin, but stdin is a terminal. Pipe the JSON in, for example: cat data.json | ynab ... ${flag} -`,
        400
      );
    }
    return withoutByteOrderMark(await readStdin());
  }
  if (value.startsWith('@')) {
    const path = value.slice(1);
    try {
      return withoutByteOrderMark(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new YnabCliError(
        `Cannot read ${flag} file "${path}": ${error instanceof Error ? error.message : String(error)}`,
        400
      );
    }
  }
  return value;
}

/** Read and parse a JSON option (inline, @file, or - for stdin). */
export async function readJsonInput(value: string, flag: string): Promise<unknown> {
  const text = await readInputText(value, flag);
  if (text.trim() === '') {
    throw new YnabCliError(`${flag} is empty. ${JSON_INPUT_HELP}.`, 400);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new YnabCliError(
      `Invalid JSON in ${flag}: ${error instanceof Error ? error.message : String(error)}. ${JSON_INPUT_HELP}.`,
      400
    );
  }
}
