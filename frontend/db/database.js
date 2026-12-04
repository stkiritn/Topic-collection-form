const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_DATABASE_PATH = process.env.TOPIC_DATABASE_PATH || path.join(__dirname, 'app.sqlite');

function createDatabase(databasePath = DEFAULT_DATABASE_PATH) {
	const database = new DatabaseSync(databasePath);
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
	const getTopicById = database.prepare(
		'SELECT id, author_name AS authorName, content, created_at AS createdAt FROM topics WHERE id = ?'
	);
	const getAllTopics = database.prepare(
		'SELECT id, author_name AS authorName, content, created_at AS createdAt FROM topics ORDER BY id DESC'
	);

	return {
		saveTopic(authorName, content) {
			const result = insertTopic.run(authorName, content);
			return getTopicById.get(Number(result.lastInsertRowid));
		},
		getTopics() {
			return getAllTopics.all();
		},
		close() {
			database.close();
		}
	};
}

module.exports = { createDatabase };
