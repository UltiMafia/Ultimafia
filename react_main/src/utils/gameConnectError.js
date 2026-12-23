export function isCompetitiveAccountRequired(message) {
  return typeof message === "string" && /Competitive games require an account/i.test(message);
}

// Classify a failed /api/game/:id/connect response for the game page.
// Only authentication and access denials should be presented as permanent
// restrictions; transient server, rate-limit and network failures are retryable.
export function classifyGameConnectError(error) {
  const response = error?.response;
  const data = response?.data;
  if (data === "Game not found.") return { kind: "review" };

  const message = typeof data === "string" && data ? data : undefined;
  if (!response) return { kind: "retry" };
  if (response.status === 401) return { kind: "sign-in", message };
  if (
    response.status === 403 &&
    isCompetitiveAccountRequired(message)
  ) {
    return { kind: "sign-in", message };
  }
  if (response.status === 400 || response.status === 403) {
    return { kind: "forbidden", message };
  }
  return { kind: "retry", message };
}
