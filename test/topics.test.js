const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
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

function withTemporaryDatabase(t) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-collection-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	let store = createDatabase(databasePath);
	t.after(() => {
		try {
			store.close();
		} catch {}
		fs.rmSync(directory, { recursive: true, force: true });
	});
	return {
		databasePath,
		get store() { return store; },
		reopen() {
			store.close();
			store = createDatabase(databasePath);
			return store;
		}
	};
}

test('validates and trims the required author name and topic', () => {
	assert.deepEqual(validateTopic({ authorName: '  Hana  ', content: '  topic idea  ' }), {
		ok: true,
		topic: { authorName: 'Hana', content: 'topic idea' }
	});
	assert.match(validateTopic({ authorName: '  ', content: 'topic' }).error, /投稿者名/);
	assert.match(validateTopic({ authorName: 'Hana', content: ' \n ' }).error, /トピック/);
	assert.match(validateTopic({ authorName: 'あ'.repeat(MAX_AUTHOR_NAME_LENGTH + 1), content: 'x' }).error, /投稿者名/);
	assert.match(validateTopic({ authorName: 'Hana', content: 'あ'.repeat(MAX_TOPIC_LENGTH + 1) }).error, /トピック/);
});

test('saves author and topic in SQLite and keeps them after reopening the database', (t) => {
	const database = withTemporaryDatabase(t);
	const controller = createTopicController(database.store);
	const saveResponse = createResponse();

	controller.createTopic({ body: { authorName: '匿名', content: '保存される話題' } }, saveResponse);
	assert.equal(saveResponse.statusCode, 201);
	assert.equal(saveResponse.body.topic.authorName, '匿名');
	assert.equal(saveResponse.body.topic.content, '保存される話題');

	database.reopen();
	const listResponse = createResponse();
	databaseController(database.store).listTopics({}, listResponse);
	assert.deepEqual(
		listResponse.body.topics.map(({ authorName, content }) => ({ authorName, content })),
		[{ authorName: '匿名', content: '保存される話題' }]
	);
});

test('replays keyed creates without duplicates or recreating a deleted topic', (t) => {
	const database = withTemporaryDatabase(t);
	const controller = createTopicController(database.store);
	const payload = { authorName: 'A', content: 'Retry safely', requestId: 'retry-key-1' };
	const firstResponse = createResponse();
	controller.createTopic({ body: payload }, firstResponse);
	assert.equal(firstResponse.statusCode, 201);

	const retryResponse = createResponse();
	controller.createTopic({ body: payload }, retryResponse);
	assert.equal(retryResponse.statusCode, 200);
	assert.equal(retryResponse.body.topic.id, firstResponse.body.topic.id);
	assert.equal(database.store.getTopics().length, 1);

	assert.equal(database.store.deleteTopic(firstResponse.body.topic.id, 'A'), true);
	const deletedRetryResponse = createResponse();
	controller.createTopic({ body: payload }, deletedRetryResponse);
	assert.equal(deletedRetryResponse.statusCode, 410);
	assert.equal(database.store.getTopics().length, 0);
});

test('closes a SQLite handle when schema initialization fails', (t) => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-invalid-schema-'));
	const databasePath = path.join(directory, 'topics.sqlite');
	const brokenSchema = new DatabaseSync(databasePath);
	brokenSchema.exec('CREATE TABLE topics (id INTEGER PRIMARY KEY)');
	brokenSchema.close();
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

	assert.throws(() => createDatabase(databasePath), /author_name|no column/i);
	const reopened = new DatabaseSync(databasePath);
	reopened.close();
});

test('production topic storage configuration is validated only when the store is used', (t) => {
	const previousNodeEnv = process.env.NODE_ENV;
	const previousDatabasePath = process.env.TOPIC_DATABASE_PATH;
	const storeModulePath = require.resolve('../frontend/db');
	process.env.NODE_ENV = 'production';
	delete process.env.TOPIC_DATABASE_PATH;
	delete require.cache[storeModulePath];
	t.after(() => {
		if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = previousNodeEnv;
		if (previousDatabasePath === undefined) delete process.env.TOPIC_DATABASE_PATH;
		else process.env.TOPIC_DATABASE_PATH = previousDatabasePath;
		delete require.cache[storeModulePath];
	});

	const store = require('../frontend/db');
	assert.throws(() => store.getTopics(), /TOPIC_DATABASE_PATH/);
});

function databaseController(store) {
	return createTopicController(store);
}

test('rejects invalid submissions and reports database save failures', () => {
	let saved = false;
	const controller = createTopicController({
		saveTopic() { saved = true; },
		getTopics() { return []; }
	});
	const invalidResponse = createResponse();
	controller.createTopic({ body: { authorName: '匿名', content: '  ' } }, invalidResponse);
	assert.equal(invalidResponse.statusCode, 400);
	assert.match(invalidResponse.body.error, /トピック/);
	assert.equal(saved, false);

	const failingController = createTopicController({
		saveTopic() { throw new Error('disk full'); },
		getTopics() { return []; }
	});
	const failureResponse = createResponse();
	failingController.createTopic({ body: { authorName: '匿名', content: 'topic' } }, failureResponse);
	assert.equal(failureResponse.statusCode, 500);
	assert.match(failureResponse.body.error, /保存できません/);
});

test('reports a database read failure as a user-facing error', () => {
	const controller = createTopicController({ getTopics() { throw new Error('database unavailable'); } });
	const response = createResponse();
	controller.listTopics({}, response);
	assert.equal(response.statusCode, 500);
	assert.match(response.body.error, /読み込めません/);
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
