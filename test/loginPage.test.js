const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const loginHtml = fs.readFileSync(path.join(__dirname, '../frontend/src/index.html'), 'utf8');
const loginScript = loginHtml.match(/<script>([\s\S]*?)<\/script>/)[1];

function runLoginScript(search, serverStatus) {
	const elements = {
		'login-error': { hidden: true },
		'login-locked': { hidden: true },
		password: { disabled: false }
	};
	const submitButton = { disabled: false };
	const timers = [];
	const historyUpdates = [];
	const window = {
		location: { search, href: `https://example.test/${search}` },
		history: {
			replaceState(_state, _title, url) {
				historyUpdates.push(String(url));
			}
		},
		setTimeout(callback, delay) {
			timers.push({ callback, delay });
		}
	};
	const document = {
		getElementById(id) {
			return elements[id];
		},
		querySelector() {
			return submitButton;
		}
	};
	const fetch = async () => ({ ok: true, json: async () => serverStatus });
	const script = new vm.Script(loginScript);
	script.runInNewContext({ window, document, fetch, URL, URLSearchParams });

	return new Promise((resolve) => {
		setImmediate(() => resolve({ elements, submitButton, timers, historyUpdates }));
	});
}

test('a crafted lockout URL cannot disable the form when the server reports no lock', async () => {
	const result = await runLoginScript('?locked=1&retryAfter=1200', {
		locked: false,
		retryAfterSeconds: 0
	});

	assert.equal(result.elements.password.disabled, false);
	assert.equal(result.submitButton.disabled, false);
	assert.equal(result.elements['login-locked'].hidden, true);
	assert.equal(result.timers.length, 0);
	assert.equal(new URL(result.historyUpdates[0]).search, '');
});

test('the form is disabled only when the server confirms an active lock', async () => {
	const result = await runLoginScript('', {
		locked: true,
		retryAfterSeconds: 45
	});

	assert.equal(result.elements.password.disabled, true);
	assert.equal(result.submitButton.disabled, true);
	assert.equal(result.elements['login-locked'].hidden, false);
	assert.equal(result.timers[0].delay, 45_000);
});
