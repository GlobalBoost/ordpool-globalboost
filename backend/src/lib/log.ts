/** Small structured logger (JSON lines in production, readable lines in a terminal). */
type Level = 'debug' | 'info' | 'warn' | 'error';
const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[(process.env.LOG_LEVEL as Level) || 'info'] ?? LEVELS.info;
const pretty = process.stdout.isTTY && process.env.LOG_FORMAT !== 'json';

function write(level: Level, a: unknown, b?: string): void {
  if (LEVELS[level] < threshold) return;
  const msg = typeof a === 'string' ? a : (b ?? '');
  const fields = typeof a === 'object' && a !== null ? (a as Record<string, unknown>) : {};
  if (fields.err instanceof Error) {
    const e = fields.err;
    fields.err = { message: e.message, stack: e.stack, ...(e as any) };
  }
  if (pretty) {
    const extra = Object.keys(fields).length ? ' ' + JSON.stringify(fields) : '';
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}${extra}`;
    (level === 'error' ? console.error : console.log)(line);
  } else {
    const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields });
    (level === 'error' ? console.error : console.log)(line);
  }
}

export const log = {
  debug: (a: unknown, b?: string) => write('debug', a, b),
  info: (a: unknown, b?: string) => write('info', a, b),
  warn: (a: unknown, b?: string) => write('warn', a, b),
  error: (a: unknown, b?: string) => write('error', a, b),
};
