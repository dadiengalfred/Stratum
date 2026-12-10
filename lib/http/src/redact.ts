const SECRET_PARAM = /(api[-_]?key|key|token|secret)/i;

/** Strips credential-looking query params so URLs are safe to log and to put in errors. */
export function redactUrl(url: string | URL): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "[unparseable url]";
  }
  for (const name of [...parsed.searchParams.keys()]) {
    if (SECRET_PARAM.test(name)) parsed.searchParams.set(name, "[redacted]");
  }
  parsed.username = "";
  parsed.password = "";
  // Telegram puts the bot token in the path: /bot<id>:<secret>/method.
  parsed.pathname = parsed.pathname.replace(/\/bot\d+:[\w-]+/g, "/bot[redacted]");
  return parsed.toString();
}
