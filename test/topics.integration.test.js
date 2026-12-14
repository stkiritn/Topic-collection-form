const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const test = require('node:test');

const root = path.join(__dirname, '..');
const supportsLocalLibsql = !(process.platform === 'win32' && process.arch === 'arm64');

async function getFreePort() {
	const listener = net.createServer();
	await new Promise((resolve, reject) => {
		listener.once('error', reject);
		listener.listen(0, '127.0.0.1', resolve);
	});
	const { port } = listener.address();
	await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
	return port;
}

async function waitForServer(child, url, getOutput) {
	for (let attempt = 0; attempt < 50; attempt += 1) {
		if (child.exitCode !== null) throw new Error(`Server exited early: ${getOutput()}`);
		try {
			const response = await fetch(url, { signal: AbortSignal.timeout(500) });
			if (response.ok) return;
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`Server did not start: ${getOutput()}`);
}

test('authenticated users can save, retrieve, and reload shared topics over HTTP', {
	timeout: 20_000,
	skip: !supportsLocalLibsql
}, async (t) => {
	const port = await getFreePort();
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-http-test-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	const child = spawn(process.execPath, ['frontend/server.js'], {
		cwd: root,
		stdio: ['ignore', 'pipe', 'pipe'],
		env: {
			...process.env,
			APP_PASSWORD: 'test-password',
			TOPIC_LIST_PIN: 'test-list-pin',
			SESSION_SECRET: 'test-session-secret',
			LIBSQL_URL: '',
			LIBSQL_AUTH_TOKEN: '',
			TOPIC_DATABASE_PATH: databasePath,
			PORT: String(port),
			NODE_ENV: 'test'
		}
	});
	let output = '';
	child.stdout.on('data', (chunk) => { output += chunk.toString(); });
	child.stderr.on('data', (chunk) => { output += chunk.toString(); });
	t.after(async () => {
		if (child.exitCode === null) {
			child.kill();
			await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 3000))]);
		}
		fs.rmSync(directory, { recursive: true, force: true });
	});

	const baseUrl = `http://127.0.0.1:${port}`;
	await waitForServer(child, `${baseUrl}/`, () => output);
	const unauthenticatedTopics = await fetch(`${baseUrl}/api/topics`);
	assert.equal(unauthenticatedTopics.status, 401);
	assert.match((await unauthenticatedTopics.json()).error, /認証/);

	const login = await fetch(`${baseUrl}/login`, {
		method: 'POST',
		redirect: 'manual',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ password: 'test-password' })
	});
	assert.equal(login.status, 302);
	assert.equal(login.headers.get('location'), '/display');
	const sessionCookie = login.headers.get('set-cookie')?.split(';', 1)[0];
	assert.ok(sessionCookie);
	const sessionContextResponse = await fetch(`${baseUrl}/api/session-context`, { headers: { Cookie: sessionCookie } });
	assert.equal(sessionContextResponse.status, 200);
	const sessionContext = await sessionContextResponse.json();
	assert.equal(typeof sessionContext.databaseGeneration, 'string');

	const page = await fetch(`${baseUrl}/display`, { headers: { Cookie: sessionCookie } });
	assert.equal(page.status, 200);
	const pageHtml = await page.text();
	assert.match(pageHtml, /topic-form/);
	assert.match(pageHtml, /<form id="topic-form" method="post" action="\/api\/topics">/);
	assert.match(pageHtml, /topic-access-form/);
	assert.match(pageHtml, /topic-fullscreen-open/);
	assert.doesNotMatch(pageHtml, /id="delete-section"[^>]*hidden/);

	const lockedList = await fetch(`${baseUrl}/api/topics`, { headers: { Cookie: sessionCookie } });
	assert.equal(lockedList.status, 403);
	const wrongPin = await fetch(`${baseUrl}/api/topics/unlock`, {
		method: 'POST',
		headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({ pin: 'wrong-pin' })
	});
	assert.equal(wrongPin.status, 401);
	const searchWithoutPin = await fetch(`${baseUrl}/api/topics/search`, {
		method: 'POST',
		headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({ authorName: 'Someone' })
	});
	assert.equal(searchWithoutPin.status, 200);
	const unlock = await fetch(`${baseUrl}/api/topics/unlock`, {
		method: 'POST',
		headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({ pin: 'test-list-pin' })
	});
	assert.equal(unlock.status, 200);

	const saved = await fetch(`${baseUrl}/api/topics`, {
		method: 'POST',
		headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			authorName: '花子', content: 'おすすめの本', requestId: `${sessionContext.databaseGeneration}-http-test-save-1`,
			databaseGeneration: sessionContext.databaseGeneration
		})
	});
	assert.equal(saved.status, 201);
	assert.equal((await saved.json()).topic.authorName, '花子');

	const list = await fetch(`${baseUrl}/api/topics`, { headers: { Cookie: sessionCookie } });
	assert.equal(list.status, 200);
	assert.deepEqual((await list.json()).topics.map(({ authorName, content }) => ({ authorName, content })), [
		{ authorName: '花子', content: 'おすすめの本' }
	]);

	const invalid = await fetch(`${baseUrl}/api/topics`, {
		method: 'POST',
		headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
		body: JSON.stringify({ authorName: '花子', content: '   ' })
	});
	assert.equal(invalid.status, 400);
	assert.match((await invalid.json()).error, /トピック/);
});
