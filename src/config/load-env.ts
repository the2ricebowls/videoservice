import { existsSync, readFileSync } from 'fs';

export function loadEnvironment(envFilePath = process.env.APP_ENV_FILE?.trim() || '.env') {
  if (!envFilePath || !existsSync(envFilePath)) {
    return false;
  }

  const content = readFileSync(envFilePath, 'utf8');

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine || trimmedLine.startsWith('#')) {
      continue;
    }

    const delimiterIndex = trimmedLine.indexOf('=');
    if (delimiterIndex <= 0) {
      continue;
    }

    const key = trimmedLine.slice(0, delimiterIndex).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }

    const rawValue = trimmedLine.slice(delimiterIndex + 1);
    process.env[key] = stripWrappingQuotes(rawValue);
  }

  return true;
}

function stripWrappingQuotes(value: string) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}
