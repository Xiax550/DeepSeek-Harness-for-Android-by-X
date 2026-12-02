/** Keep delayed turn-end notifications from ending a newer turn's lease. */
export function taskLeaseId(sessionId, event) {
  const turn = event?.data?.turn;
  return Number.isSafeInteger(turn) && turn >= 0
    ? `${sessionId}:turn:${turn}` : sessionId;
}
