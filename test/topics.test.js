const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createClient } = require('@libsql/client');
const { pathToFileURL } = require('node:url');
const { createDatabase } = require('../frontend/db/database');
const { createTopicController } = require('../frontend/routes/topicController');
const { MAX_AUTHOR_NAME_LENGTH, MAX_TOPIC_LENGTH, validateTopic } = require('../frontend/routes/topicValidation');
const { shuffleTopics } = require('../frontend/src/js/display');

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
		}
	};
}

async function withTemporaryDatabase(t) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-collection-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	let store = await createDatabase(databasePath);
	t.after(async () => {
		try {
			store.close();
		} catch {}
		fs.rmSync(directory, { recursive: true, force: true });
	});
	return {
		databasePath,
		get store() { return store; },
		async reopen() {
			store.close();
			store = await createDatabase(databasePath);
			return store;
		}
	};
}

test('validates and trims the required author name and topic', () => {
	assert.deepEqual(validateTopic({ authorName: '  Hana  ', content: '  topic idea  ' }), {
		ok: true,
		topic: { authorName: 'Hana', content: 'topic idea' }
	});
	assert.match(validateTopic({ authorName: '  ', content: 'topic' }).error, /謚慕ｨｿ閠・錐/);
	assert.match(validateTopic({ authorName: 'Hana', content: ' \n ' }).error, /繝医ヴ繝・け/);
	assert.match(validateTopic({ authorName: '縺・.repeat(MAX_AUTHOR_NAME_LENGTH + 1), content: 'x' }).error, /謚慕ｨｿ閠・錐/);
	assert.match(validateTopic({ authorName: 'Hana', content: '縺・.repeat(MAX_TOPIC_LENGTH + 1) }).error, /繝医ヴ繝・け/);
});

test('saves author and topic in SQLite and keeps them after reopening the database', async (t) => {
	const database = await withTemporaryDatabase(t);
	const controller = createTopicController(database.store);
	const saveResponse = createResponse();

	await controller.createTopic({ body: { authorName: '蛹ｿ蜷・, content: '菫晏ｭ倥＆繧後ｋ隧ｱ鬘・ } }, saveResponse);
	assert.equal(saveResponse.statusCode, 201);
	assert.equal(saveResponse.body.topic.authorName, '蛹ｿ蜷・);
	assert.equal(saveResponse.body.topic.content, '菫晏ｭ倥＆繧後ｋ隧ｱ鬘・);

	await database.reopen();
	const listResponse = createResponse();
	await databaseController(database.store).listTopics({}, listResponse);
	assert.deepEqual(
		listResponse.body.topics.map(({ authorName, content }) => ({ authorName, content })),
		[{ authorName: '蛹ｿ蜷・, content: '菫晏ｭ倥＆繧後ｋ隧ｱ鬘・ }]
	);
});

test('replays keyed creates without duplicates or recreating a deleted topic', async (t) => {
	const database = await withTemporaryDatabase(t);
	const controller = createTopicController(database.store);
	const payload = { authorName: 'A', content: 'Retry safely', requestId: 'retry-key-1' };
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

test('closes a SQLite handle when schema initialization fails', async (t) => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-invalid-schema-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	const brokenSchema = createClient({ url: pathToFileURL(databasePath).href });
	await brokenSchema.execute('CREATE TABLE topics (id INTEGER PRIMARY KEY)');
	brokenSchema.close();
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

	await assert.rejects(() => createDatabase(databasePath), /author_name|no column/i);
	const reopened = createClient({ url: pathToFileURL(databasePath).href });
	reopened.close();
});

test('production topic storage configuration is validated only when the store is used', async (t) => {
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
	await assert.rejects(() => store.getTopics(), /LIBSQL_URL or TOPIC_DATABASE_PATH/);
});

function databaseController(store) {
	return createTopicController(store);
}

test('rejects invalid submissions and reports database save failures', async () => {
	let saved = false;
	const controller = createTopicController({
		saveTopic() { saved = true; },
		getTopics() { return []; }
	});
	const invalidResponse = createResponse();
	await controller.createTopic({ body: { authorName: '蛹ｿ蜷・, content: '  ' } }, invalidResponse);
	assert.equal(invalidResponse.statusCode, 400);
	assert.match(invalidResponse.body.error, /繝医ヴ繝・け/);
	assert.equal(saved, false);

	const failingController = createTopicController({
		saveTopic() { throw new Error('disk full'); },
		getTopics() { return []; }
	});
	const failureResponse = createResponse();
	await failingController.createTopic({ body: { authorName: '蛹ｿ蜷・, content: 'topic' } }, failureResponse);
	assert.equal(failureResponse.statusCode, 500);
	assert.match(failureResponse.body.error, /菫晏ｭ倥〒縺阪∪縺帙ｓ/);
});

test('reports a database read failure as a user-facing error', async () => {
	const controller = createTopicController({ getTopics() { throw new Error('database unavailable'); } });
	const response = createResponse();
	await controller.listTopics({}, response);
	assert.equal(response.statusCode, 500);
	assert.match(response.body.error, /隱ｭ縺ｿ霎ｼ繧√∪縺帙ｓ/);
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
	const expected = [...topics].sort((left, right) => hashId(left.id) - hashId(right.id)).map((topic) => topic.id);
	assert.deepEqual(shuffleTopics(topics).map((topic) => topic.id), expected);
	assert.deepEqual(shuffleTopics([...topics].reverse()).map((topic) => topic.id), expected);
});
