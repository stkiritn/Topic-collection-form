const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');

const DEFAULT_DATABASE_PATH = path.join(__dirname, 'app.sqlite');

function hashTopicPayload(authorName, content) {
	return createHash('sha256').update(JSON.stringify([authorName, content])).digest('hex');
}

function createDatabase(databasePath) {
	const resolvedPath = databasePath || process.env.TOPIC_DATABASE_PATH ||
		(process.env.NODE_ENV === 'production' ? null : DEFAULT_DATABASE_PATH);
	if (!resolvedPath) {
		throw new Error('TOPIC_DATABASE_PATH must point to persistent storage in production');
	}

	const database = new DatabaseSync(resolvedPath);
	try {
		database.exec(`
			CREATE TABLE IF NOT EXISTS topics (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				author_name TEXT NOT NULL CHECK (length(trim(author_name)) BETWEEN 1 AND 50),
				content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 500),
				created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
				request_id TEXT
			)
		`);
		const topicColumns = database.prepare('PRAGMA table_info(topics)').all();
		if (!topicColumns.some((column) => column.name === 'request_id')) {
			database.exec('ALTER TABLE topics ADD COLUMN request_id TEXT');
		}
		database.exec('CREATE UNIQUE INDEX IF NOT EXISTS topics_request_id_unique ON topics(request_id)');
		database.exec(`
			CREATE TABLE IF NOT EXISTS topic_create_requests (
				request_id TEXT PRIMARY KEY,
				payload_hash TEXT NOT NULL,
				topic_id INTEGER NOT NULL,
				is_deleted INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
			)
		`);
		const legacyRequests = database.prepare(
			'SELECT id, request_id, author_name, content FROM topics WHERE request_id IS NOT NULL'
		).all();
		const insertCreateRequest = database.prepare(
			'INSERT OR IGNORE INTO topic_create_requests (request_id, payload_hash, topic_id) VALUES (?, ?, ?)'
		);
		for (const legacyRequest of legacyRequests) {
			insertCreateRequest.run(
				legacyRequest.request_id,
				hashTopicPayload(legacyRequest.author_name, legacyRequest.content),
				legacyRequest.id
			);
		}

		const insertTopic = database.prepare(
			'INSERT INTO topics (author_name, content, request_id) VALUES (?, ?, ?) ON CONFLICT(request_id) DO NOTHING'
		);
		const getCreateRequest = database.prepare(
			'SELECT payload_hash AS payloadHash, topic_id AS topicId, is_deleted AS isDeleted FROM topic_create_requests WHERE request_id = ?'
		);
		const recordCreateRequest = database.prepare(
			'INSERT INTO topic_create_requests (request_id, payload_hash, topic_id) VALUES (?, ?, ?)'
		);
		const markRequestDeletedById = database.prepare(
			'UPDATE topic_create_requests SET is_deleted = 1 WHERE topic_id = ?'
		);
		const markRequestDeletedByKey = database.prepare(
			'UPDATE topic_create_requests SET is_deleted = 1 WHERE request_id = ?'
		);
		const getTopicById = database.prepare(
			'SELECT id, author_name AS authorName, content FROM topics WHERE id = ?'
		);
		const deleteTopicByIdAndAuthor = database.prepare(
			'DELETE FROM topics WHERE id = ? AND author_name = ?'
		);
		const deleteTopicById = database.prepare(
			'DELETE FROM topics WHERE id = ?'
		);
		const getAllTopics = database.prepare(
			'SELECT id, author_name AS authorName, content, created_at AS createdAt FROM topics ORDER BY id DESC'
		);
		function removeTopic(statement, parameters, id) {
			database.exec('BEGIN IMMEDIATE');
			try {
				const result = statement.run(...parameters);
				const deleted = Number(result.changes) > 0;
				if (deleted) markRequestDeletedById.run(id);
				database.exec('COMMIT');
				return deleted;
			} catch (error) {
				database.exec('ROLLBACK');
				throw error;
			}
		}

		return {
			saveTopic(authorName, content, requestId = null) {
				if (!requestId) {
					const result = insertTopic.run(authorName, content, null);
					const topic = getTopicById.get(Number(result.lastInsertRowid));
					if (!topic) throw new Error('Saved topic could not be retrieved');
					return { ...topic, id: Number(topic.id), replayed: false, deleted: false };
				}

				database.exec('BEGIN IMMEDIATE');
				try {
					const payloadHash = hashTopicPayload(authorName, content);
					const priorRequest = getCreateRequest.get(requestId);
					if (priorRequest) {
						if (priorRequest.payloadHash !== payloadHash) {
							const error = new Error('Request ID was already used for a different topic');
							error.code = 'REQUEST_ID_CONFLICT';
							throw error;
						}

						let deleted = Number(priorRequest.isDeleted) === 1;
						const topic = getTopicById.get(Number(priorRequest.topicId));
						if (!topic) {
							deleted = true;
							markRequestDeletedByKey.run(requestId);
						}
						database.exec('COMMIT');
						return {
							id: Number(priorRequest.topicId),
							authorName,
							content,
							replayed: true,
							deleted
						};
					}

					const result = insertTopic.run(authorName, content, requestId);
					const topicId = Number(result.lastInsertRowid);
					recordCreateRequest.run(requestId, payloadHash, topicId);
					database.exec('COMMIT');
					return { id: topicId, authorName, content, replayed: false, deleted: false };
				} catch (error) {
					database.exec('ROLLBACK');
					throw error;
				}
			},
			getTopics() {
				return getAllTopics.all();
			},
			deleteTopic(id, authorName) {
				return removeTopic(deleteTopicByIdAndAuthor, [id, authorName], id);
			},
			deleteAnyTopic(id) {
				return removeTopic(deleteTopicById, [id], id);
			},
			close() {
				database.close();
			}
		};
	} catch (error) {
		try {
			database.close();
		} catch {}
		throw error;
	}
}

module.exports = { createDatabase };
