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
				created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
			)
		`);

		const insertTopic = database.prepare(
			'INSERT INTO topics (author_name, content) VALUES (?, ?)'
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
			saveTopic(authorName, content) {
				const result = insertTopic.run(authorName, content);
				return { id: Number(result.lastInsertRowid), authorName, content };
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
