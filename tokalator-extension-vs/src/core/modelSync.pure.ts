export const CLAUDE_CODE_LIVE_MS = 30 * 60_000;
export const MANUAL_HOLD_MS = 30 * 60_000;

export function manualHold(last: { source: string; timestamp: number } | undefined, now: number): boolean {
  return last?.source === 'manual' && now - last.timestamp < MANUAL_HOLD_MS;
}

/**
 * The catalog model Claude Code is using, when it should become the active model:
 * the session is live and newer than the last model switch from any other source.
 */
export function claudeCodeModelToSync(
  session: { modelId: string | null; lastAt: string } | null,
  activeId: string,
  lastSwitchAt: number | undefined,
  now: number,
  held = false,
): string | null {
  if (held) { return null; }
  if (!session?.modelId || session.modelId === activeId) { return null; }
  const at = Date.parse(session.lastAt);
  if (!(now - at < CLAUDE_CODE_LIVE_MS)) { return null; }
  if (lastSwitchAt !== undefined && lastSwitchAt > at) { return null; }
  return session.modelId;
}
