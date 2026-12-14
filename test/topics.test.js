const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const { createDatabase } = require('../frontend/db/database');
const { createTopicController } = require('../frontend/routes/topicController');
const { MAX_AUTHOR_NAME_LENGTH, MAX_TOPIC_LENGTH, validateTopic } = require('../frontend/routes/topicValidation');
const { shuffleTopics } = require('../frontend/src/js/display');

const supportsLocalLibsql = !(process.platform === 'win32' && process.arch === 'arm64');

function createLocalClient(databasePath) {
	const { createClient } = require('@libsql/client/node');
	return createClient({ url: pathToFileURL(databasePath).href });
}

function createResponse() {
	return {
		statusCode: 200,
		body: null,
		status(code) {
			this.statusCode = code;
			return this;
		},
		json(body) {
			this.body = body;
			return this;
		},
		end() {
			return this;
		}
	};
}

async function withTemporaryDatabase(t) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-collection-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	let store = await createDatabase(databasePath);
	t.after(() => {
		store.close();
		fs.rmSync(directory, { recursive: true, force: true });
	});
	return {
		get store() { return store; },
		async reopen() {
			store.close();
			store = await createDatabase(databasePath);
			return store;
		}
	};
}

test('validates and trims author names and topics', () => {
	assert.deepEqual(validateTopic({ authorName: '  Hana  ', content: '  topic idea  ' }), {
		ok: true,
		topic: { authorName: 'Hana', content: 'topic idea' }
	});
	assert.equal(validateTopic({ authorName: '  ', content: 'topic' }).ok, false);
	assert.equal(validateTopic({ authorName: 'Hana', content: ' \n ' }).ok, false);
	assert.equal(validateTopic({ authorName: 'x'.repeat(MAX_AUTHOR_NAME_LENGTH + 1), content: 'x' }).ok, false);
	assert.equal(validateTopic({ authorName: 'Hana', content: 'x'.repeat(MAX_TOPIC_LENGTH + 1) }).ok, false);
});

test('persists topics across database reopen', { skip: !supportsLocalLibsql }, async (t) => {
	const database = await withTemporaryDatabase(t);
	const controller = createTopicController(database.store);
	const saveResponse = createResponse();
	const databaseGeneration = await database.store.getDatabaseGeneration();
	await controller.createTopic({ body: {
		authorName: 'Hana', content: 'A topic', requestId: `${databaseGeneration}-persist-1`, databaseGeneration
	} }, saveResponse);
	assert.equal(saveResponse.statusCode, 201);

	await database.reopen();
	const listResponse = createResponse();
	await createTopicController(database.store).listTopics({}, listResponse);
	assert.deepEqual(listResponse.body.topics.map(({ authorName, content }) => ({ authorName, content })), [
		{ authorName: 'Hana', content: 'A topic' }
	]);
});

test('replays keyed creates without duplicates or restoring a deleted topic', { skip: !supportsLocalLibsql }, async (t) => {
	const database = await withTemporaryDatabase(t);
	const controller = createTopicController(database.store);
	const payload = {
		authorName: 'A', content: 'Retry safely',
		databaseGeneration: await database.store.getDatabaseGeneration()
	};
	payload.requestId = `${payload.databaseGeneration}-retry-key-1`;
	const firstResponse = createResponse();
	await controller.createTopic({ body: payload }, firstResponse);
	assert.equal(firstResponse.statusCode, 201);

	const retryResponse = createResponse();
	await controller.createTopic({ body: payload }, retryResponse);
	assert.equal(retryResponse.statusCode, 200);
	assert.equal(retryResponse.body.topic.id, firstResponse.body.topic.id);
	assert.equal((await database.store.getTopics()).length, 1);

	assert.equal(await database.store.deleteTopic(firstResponse.body.topic.id, 'A'), true);
	const deletedRetryResponse = createResponse();
	await controller.createTopic({ body: payload }, deletedRetryResponse);
	assert.equal(deletedRetryResponse.statusCode, 410);
	assert.equal((await database.store.getTopics()).length, 0);
});

test('closes the client when schema initialization fails', { skip: !supportsLocalLibsql }, async (t) => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-invalid-schema-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	const brokenSchema = createLocalClient(databasePath);
	await brokenSchema.execute('CREATE TABLE topics (id INTEGER PRIMARY KEY)');
	brokenSchema.close();
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

	await assert.rejects(() => createDatabase(databasePath));
	const reopened = createLocalClient(databasePath);
	reopened.close();
});

test('validates production database configuration when the store is used', async (t) => {
	const previousNodeEnv = process.env.NODE_ENV;
	const previousDatabasePath = process.env.TOPIC_DATABASE_PATH;
	const previousLibsqlUrl = process.env.LIBSQL_URL;
	const storeModulePath = require.resolve('../frontend/db');
	process.env.NODE_ENV = 'production';
	delete process.env.TOPIC_DATABASE_PATH;
	delete process.env.LIBSQL_URL;
	delete require.cache[storeModulePath];
	t.after(() => {
		if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = previousNodeEnv;
		if (previousDatabasePath === undefined) delete process.env.TOPIC_DATABASE_PATH;
		else process.env.TOPIC_DATABASE_PATH = previousDatabasePath;
		if (previousLibsqlUrl === undefined) delete process.env.LIBSQL_URL;
		else process.env.LIBSQL_URL = previousLibsqlUrl;
		delete require.cache[storeModulePath];
	});

	const store = require('../frontend/db');
	await assert.rejects(() => store.getTopics(), /LIBSQL_URL must point to the production libSQL database/);
});

test('rejects invalid submissions and reports database save failures', async () => {
	let saved = false;
	const controller = createTopicController({
		saveTopic() { saved = true; },
		getDatabaseGeneration() { return 'test-generation'; },
		getTopics() { return []; }
	});
	const invalidResponse = createResponse();
	await controller.createTopic({ body: { authorName: 'Hana', content: '  ' } }, invalidResponse);
	assert.equal(invalidResponse.statusCode, 400);
	assert.equal(saved, false);
	const missingRequestIdResponse = createResponse();
	await controller.createTopic({ body: { authorName: 'Hana', content: 'valid topic' } }, missingRequestIdResponse);
	assert.equal(missingRequestIdResponse.statusCode, 400);
	assert.equal(saved, false);

	const failingController = createTopicController({
		saveTopic() { throw new Error('database unavailable'); },
		getDatabaseGeneration() { return 'test-generation'; },
		getTopics() { return []; }
	});
	const failureResponse = createResponse();
	await failingController.createTopic({ body: {
		authorName: 'Hana', content: 'topic', requestId: 'test-generation-failure-1', databaseGeneration: 'test-generation'
	} }, failureResponse);
	assert.equal(failureResponse.statusCode, 500);
});

test('reports database read failures', async () => {
	const controller = createTopicController({ getTopics() { throw new Error('database unavailable'); } });
	const response = createResponse();
	await controller.listTopics({}, response);
	assert.equal(response.statusCode, 500);
});

test('shuffles a copy of the topic array without losing entries', () => {
	const original = ['a', 'b', 'c'];
	const shuffled = shuffleTopics(original, () => 0);
	assert.deepEqual(shuffled, ['b', 'c', 'a']);
	assert.deepEqual(original, ['a', 'b', 'c']);
	assert.deepEqual([...shuffled].sort(), [...original].sort());
});

test('orders topics by the ascending stable hash of their IDs for every input order', () => {
	const topics = [
		{ id: 12, content: 'Twelve' },
		{ id: 3, content: 'Three' },
		{ id: 7, content: 'Seven' }
	];
	function hashId(id) {
		let hash = 2166136261;
		for (const character of String(id)) {
			hash ^= character.charCodeAt(0);
			hash = Math.imul(hash, 16777619);
		}
		return hash >>> 0;
	}
	const expected = [...topics]
		.sort((left, right) => hashId(left.id) - hashId(right.id))
		.map((topic) => topic.id);
	assert.deepEqual(shuffleTopics(topics).map((topic) => topic.id), expected);
	assert.deepEqual(shuffleTopics([...topics].reverse()).map((topic) => topic.id), expected);
});
