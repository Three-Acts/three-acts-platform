const SECOND = 1000;

/** How long to wait between two looks. Less often once nobody has touched the screen for a while. */
function waitFor(idle: number, failures: number) {
  const pace = idle < 5 * 60 * SECOND ? 3 * SECOND : idle < 30 * 60 * SECOND ? 15 * SECOND : 60 * SECOND;
  return Math.max(pace, failures ? Math.min(3 * SECOND * 2 ** failures, 60 * SECOND) : 0);
}

/**
 * Asks for a version every few seconds and calls `refresh` when it differs from the one before.
 * `refresh` returns false when it couldn't take the change in yet, and is then called again.
 */
export function watchVersion({ read, refresh, isPaused }: {
  read: () => Promise<string>;
  refresh: () => Promise<boolean>;
  isPaused: () => boolean;
}) {
  let seen: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let looking = false;
  let failures = 0;
  let activeAt = Date.now();

  async function look() {
    if (stopped || looking) return;
    clearTimeout(timer);
    looking = true;
    let refreshing = 0;
    try {
      // What changes before the first answer isn't known, so that counts as a change too.
      if (isPaused()) seen ??= "";
      else {
        const version = await read();
        failures = 0;
        if (stopped) return;
        if (seen === undefined) seen = version;
        else if (version !== seen && !isPaused()) {
          const startedAt = Date.now();
          if (await refresh()) {
            seen = version;
            activeAt = Date.now();
          }
          refreshing = Date.now() - startedAt;
        }
      }
    } catch {
      // Nobody asked for this, so nothing is said. Their own next action reports what's wrong.
      seen ??= "";
      failures += 1;
    } finally {
      looking = false;
      // A large site that changes all the time isn't read all the time.
      if (!stopped) timer = setTimeout(look, Math.max(waitFor(Date.now() - activeAt, failures), refreshing * 10));
    }
  }

  void look();
  return {
    /** Someone is using this screen. Looks right away if it had slowed down. */
    touch() {
      const slowed = waitFor(Date.now() - activeAt, 0) > waitFor(0, 0);
      activeAt = Date.now();
      if (slowed) void look();
    },
    /** Someone came back to this screen. */
    wake() {
      activeAt = Date.now();
      void look();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    }
  };
}
