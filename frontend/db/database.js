const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_DATABASE_PATH = path.join(__dirname, 'app.sqlite');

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

		const insertTopic = database.prepare(
			'INSERT INTO topics (author_name, content, request_id) VALUES (?, ?, ?) ON CONFLICT(request_id) DO NOTHING'
		);
		const getTopicById = database.prepare(
			'SELECT id, author_name AS authorName, content FROM topics WHERE id = ?'
		);
		const getTopicByRequestId = database.prepare(
			'SELECT id, author_name AS authorName, content FROM topics WHERE request_id = ?'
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

		return {
			saveTopic(authorName, content, requestId = null) {
				const result = insertTopic.run(authorName, content, requestId);
				const topic = requestId
					? getTopicByRequestId.get(requestId)
					: getTopicById.get(Number(result.lastInsertRowid));
				if (!topic) throw new Error('Saved topic could not be retrieved');
				return { ...topic, id: Number(topic.id) };
			},
			getTopics() {
				return getAllTopics.all();
			},
			deleteTopic(id, authorName) {
				return Number(deleteTopicByIdAndAuthor.run(id, authorName).changes) > 0;
			},
			deleteAnyTopic(id) {
				return Number(deleteTopicById.run(id).changes) > 0;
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
