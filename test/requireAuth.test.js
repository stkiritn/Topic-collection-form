const assert = require('node:assert/strict');
const test = require('node:test');
const requireAuth = require('../frontend/middleware/requireAuth');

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

test('allows a session authenticated by the login route', () => {
	const response = createResponse();
	let nextCalled = false;

	requireAuth({ session: { authenticated: true }, path: '/display' }, response, () => {
		nextCalled = true;
	});

	assert.equal(nextCalled, true);
});

test('returns 401 for an unauthenticated API request', () => {
	const response = createResponse();

	requireAuth({ session: {}, path: '/api/secret-data' }, response, () => {});

	assert.equal(response.statusCode, 401);
	assert.ok(response.body.error);
});

test('redirects an unauthenticated page request to the login page', () => {
	const response = createResponse();

	requireAuth({ session: {}, path: '/display' }, response, () => {});

	assert.equal(response.redirectPath, '/');
});
