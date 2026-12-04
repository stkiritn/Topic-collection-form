const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_LOCKOUT_MS = 20 * 60 * 1000;

function createLoginAttemptLimiter({
	maxAttempts = DEFAULT_MAX_ATTEMPTS,
	lockoutMs = DEFAULT_LOCKOUT_MS,
	now = Date.now
} = {}) {
	if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
		throw new TypeError('maxAttempts must be a positive integer');
	}
	if (!Number.isFinite(lockoutMs) || lockoutMs < 1) {
		throw new TypeError('lockoutMs must be a positive number');
	}

	const attemptsByIp = new Map();
	const cleanupTimer = setInterval(() => {
		const currentTime = now();
		for (const [ip, state] of attemptsByIp) {
			const expiresAt = state.lockedUntil ?? state.lastAttemptAt + lockoutMs;
			if (currentTime >= expiresAt) attemptsByIp.delete(ip);
		}
	}, Math.min(lockoutMs, 60_000));
	cleanupTimer.unref();

	function getStatus(ip) {
		const key = String(ip || 'unknown');
		const state = attemptsByIp.get(key);
		if (!state) return { locked: false, attemptsRemaining: maxAttempts };

		const currentTime = now();
		if (state.lockedUntil) {
			if (currentTime < state.lockedUntil) {
				return {
					locked: true,
					retryAfterMs: state.lockedUntil - currentTime,
					attemptsRemaining: 0
				};
			}
			attemptsByIp.delete(key);
			return { locked: false, attemptsRemaining: maxAttempts };
		}

		if (currentTime - state.lastAttemptAt >= lockoutMs) {
			attemptsByIp.delete(key);
			return { locked: false, attemptsRemaining: maxAttempts };
		}
		return { locked: false, attemptsRemaining: maxAttempts - state.attempts };
	}

	function recordFailure(ip) {
		const key = String(ip || 'unknown');
		const currentStatus = getStatus(key);
		if (currentStatus.locked) return currentStatus;

		const currentTime = now();
		const state = attemptsByIp.get(key) || { attempts: 0 };
		state.attempts += 1;
		state.lastAttemptAt = currentTime;
		if (state.attempts >= maxAttempts) {
			state.lockedUntil = currentTime + lockoutMs;
		}
		attemptsByIp.set(key, state);
		return getStatus(key);
	}

	function reset(ip) {
		attemptsByIp.delete(String(ip || 'unknown'));
	}

	return { getStatus, recordFailure, reset };
}

module.exports = { createLoginAttemptLimiter };
