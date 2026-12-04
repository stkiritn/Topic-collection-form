const assert = require('node:assert/strict');
const test = require('node:test');
const requireAuth = require('../frontend/middleware/requireAuth');
const { createLoginAttemptLimiter } = require('../frontend/middleware/loginAttemptLimiter');
const { createAuthVersion } = require('../frontend/middleware/authVersion');

function createResponse() {
	return {
		statusCode: null,
		body: null,
		redirectPath: null,
		status(code) {
			this.statusCode = code;
			return this;
		},
		json(body) {
			this.body = body;
			return this;
		},
		redirect(path) {
			this.redirectPath = path;
			return this;
		}
	};
}

test('allows a session authenticated by the login route', (t) => {
	const previousPassword = process.env.APP_PASSWORD;
	const previousSessionSecret = process.env.SESSION_SECRET;
	process.env.APP_PASSWORD = 'test-password';
	process.env.SESSION_SECRET = 'test-session-secret';
	t.after(() => {
		if (previousPassword === undefined) delete process.env.APP_PASSWORD;
		else process.env.APP_PASSWORD = previousPassword;
		if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
		else process.env.SESSION_SECRET = previousSessionSecret;
	});

	const response = createResponse();
	let nextCalled = false;

	requireAuth({
		session: {
			authenticated: true,
			authVersion: createAuthVersion(process.env.APP_PASSWORD, process.env.SESSION_SECRET)
		},
		path: '/display'
	}, response, () => {
		nextCalled = true;
	});

	assert.equal(nextCalled, true);
});

test('returns 401 for an unauthenticated API request', () => {
	const response = createResponse();

	requireAuth({ session: {}, originalUrl: '/api/secret-data', path: '/' }, response, () => {});

	assert.equal(response.statusCode, 401);
	assert.ok(response.body.error);
});

test('redirects an unauthenticated page request to the login page', () => {
	const response = createResponse();

	requireAuth({ session: {}, path: '/display' }, response, () => {});

	assert.equal(response.redirectPath, '/');
});

test('does not clear a cookie for an unauthenticated logout request', () => {
	const response = createResponse();

	requireAuth({ session: {}, path: '/logout' }, response, () => {
		assert.fail('unauthenticated logout must not reach the route handler');
	});

	assert.equal(response.redirectPath, '/');
});

test('denies existing sessions when the password changes', (t) => {
	const previousPassword = process.env.APP_PASSWORD;
	const previousSessionSecret = process.env.SESSION_SECRET;
	process.env.APP_PASSWORD = 'new-password';
	process.env.SESSION_SECRET = 'session-secret';
	t.after(() => {
		if (previousPassword === undefined) delete process.env.APP_PASSWORD;
		else process.env.APP_PASSWORD = previousPassword;
		if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
		else process.env.SESSION_SECRET = previousSessionSecret;
	});

	const response = createResponse();
	const previousAuthVersion = createAuthVersion('old-password', 'session-secret');

	requireAuth({
		session: { authenticated: true, authVersion: previousAuthVersion },
		path: '/display'
	}, response, () => assert.fail('session from before password rotation must be denied'));

	assert.equal(response.redirectPath, '/');
});

test('locks one client IP for 20 minutes after five incorrect attempts', () => {
	let currentTime = 1_000;
	const limiter = createLoginAttemptLimiter({ now: () => currentTime });

	for (let attempt = 1; attempt < 5; attempt += 1) {
		const status = limiter.recordFailure('192.0.2.1');
		assert.equal(status.locked, false);
		assert.equal(status.attemptsRemaining, 5 - attempt);
	}

	const lockedStatus = limiter.recordFailure('192.0.2.1');
	assert.equal(lockedStatus.locked, true);
	assert.equal(lockedStatus.retryAfterMs, 20 * 60 * 1000);

	currentTime += 20 * 60 * 1000 - 1;
	assert.equal(limiter.getStatus('192.0.2.1').locked, true);
	currentTime += 1;
	assert.equal(limiter.getStatus('192.0.2.1').locked, false);
});

test('uses a separate attempt budget for each IP and resets only the successful IP', () => {
	const limiter = createLoginAttemptLimiter({ now: () => 1_000 });
	limiter.recordFailure('192.0.2.1');

	assert.equal(limiter.getStatus('192.0.2.1').attemptsRemaining, 4);
	assert.equal(limiter.getStatus('192.0.2.2').attemptsRemaining, 5);
	limiter.reset('192.0.2.1');
	assert.equal(limiter.getStatus('192.0.2.1').attemptsRemaining, 5);
});
