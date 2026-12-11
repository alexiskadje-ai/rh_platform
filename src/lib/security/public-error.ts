const UNSAFE =
  /prisma|sql|syntax error|econn|password|secret|token|api[_-]?key|_KEY\b|stack|node_modules|\/src\/|invocation|p20\d\d|cuid\b|\bat\s+\S+\s+\(/i;

/** Log the real failure. Return a sentence that is safe to show in the browser. */
export function clientSafeMessage(error: unknown, fallback: string) {
  console.error("[error]", error);
  if (!(error instanceof Error)) return fallback;
  const message = error.message.trim();
  if (!message || message.length > 200 || UNSAFE.test(message)) return fallback;
  if (/\b[a-z0-9_-]{24,}\b/i.test(message)) return fallback;
  return message;
}
