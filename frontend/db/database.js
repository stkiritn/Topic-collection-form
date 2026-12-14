const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash, randomUUID } = require('node:crypto');

const DEFAULT_DATABASE_PATH = path.join(__dirname, 'app-libsql.sqlite');

function hashTopicPayload(authorName, content) {
	return createHash('sha256').update(JSON.stringify([authorName, content])).digest('hex');
}

function validateAuthenticatedUrl(remoteUrl, authToken) {
	if (!authToken) return;

	let parsedUrl;
	try {
		parsedUrl = new URL(remoteUrl);
	} catch {
		throw new Error('LIBSQL_URL must be a valid TLS URL when LIBSQL_AUTH_TOKEN is configured');
	}

	const tlsDisabled = [...parsedUrl.searchParams].some(([key, value]) =>
		key.toLowerCase() === 'tls' && value.trim() === '0'
	);
	if (!['https:', 'libsql:'].includes(parsedUrl.protocol) || tlsDisabled) {
		throw new Error('LIBSQL_AUTH_TOKEN requires HTTPS or TLS-enabled libsql://; plaintext transport is not allowed');
	}
}

function getClientConfig(databasePath) {
	// An explicit path is used by isolated tests and migration tooling; it must
	// never be silently redirected to an environment-configured remote DB.
	if (databasePath) {
		return { url: pathToFileURL(path.resolve(databasePath)).href, remote: false };
	}

	const remoteUrl = process.env.LIBSQL_URL?.trim();
	if (remoteUrl) {
		const authToken = process.env.LIBSQL_AUTH_TOKEN?.trim();
		validateAuthenticatedUrl(remoteUrl, authToken);
		return { url: remoteUrl, ...(authToken ? { authToken } : {}), remote: true };
	}
	if (process.env.NODE_ENV === 'production') {
		throw new Error('LIBSQL_URL must point to the production libSQL database');
	}

	const resolvedPath = process.env.TOPIC_DATABASE_PATH ||
		DEFAULT_DATABASE_PATH;
	return { url: pathToFileURL(path.resolve(resolvedPath)).href, remote: false };
}

function createConfiguredClient(config) {
	if (config.remote) {
		// The root/node entrypoint eagerly loads the native SQLite binding. Use
		// the HTTP-only entrypoint for remote databases so Windows ARM64 does not
		// need an unavailable local native binary just to connect remotely.
		const { remote, ...clientConfig } = config;
		return require('@libsql/client/http').createClient(clientConfig);
	}

	if (process.platform === 'win32' && process.arch === 'arm64') {
		throw new Error(
			'Local SQLite through @libsql/client is not available on Windows ARM64. Set LIBSQL_URL to a remote libSQL database or use x64 Node.js.'
		);
	}
	const { remote, ...clientConfig } = config;
	return require('@libsql/client/node').createClient(clientConfig);
}

async function withWriteTransaction(client, operation) {
	const transaction = await client.transaction('write');
	try {
		const result = await operation(transaction);
		await transaction.commit();
		return result;
	} catch (error) {
		try {
			await transaction.rollback();
		} catch {}
		throw error;
	} finally {
		transaction.close();
	}
}

async function createDatabase(databasePath) {
	const client = createConfiguredClient(getClientConfig(databasePath));
	try {
		await client.execute(`
			CREATE TABLE IF NOT EXISTS topics (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				author_name TEXT NOT NULL CHECK (length(trim(author_name)) BETWEEN 1 AND 50),
				content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 500),
				created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
				request_id TEXT
			)
		`);
		const topicColumns = await client.execute('PRAGMA table_info(topics)');
		if (!topicColumns.rows.some((column) => column.name === 'request_id')) {
			await client.execute('ALTER TABLE topics ADD COLUMN request_id TEXT');
		}
		await client.execute('CREATE UNIQUE INDEX IF NOT EXISTS topics_request_id_unique ON topics(request_id)');
		await client.execute(`
			CREATE TABLE IF NOT EXISTS topic_create_requests (
				request_id TEXT PRIMARY KEY,
				payload_hash TEXT NOT NULL,
				topic_id INTEGER NOT NULL,
				is_deleted INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
			)
		`);
		const legacyRequests = await client.execute(
			'SELECT id, request_id, author_name, content FROM topics WHERE request_id IS NOT NULL'
		);
		if (legacyRequests.rows.length) {
			await client.batch(legacyRequests.rows.map((row) => ({
				sql: 'INSERT OR IGNORE INTO topic_create_requests (request_id, payload_hash, topic_id) VALUES (?, ?, ?)',
				args: [row.request_id, hashTopicPayload(row.author_name, row.content), row.id]
			})), 'write');
		}
		await client.execute(`
			CREATE TABLE IF NOT EXISTS app_metadata (
				metadata_key TEXT PRIMARY KEY,
				metadata_value TEXT NOT NULL
			)
		`);
		await client.execute({
			sql: 'INSERT OR IGNORE INTO app_metadata (metadata_key, metadata_value) VALUES (?, ?)',
			args: ['database_generation', randomUUID()]
		});
		const generationResult = await client.execute({
			sql: 'SELECT metadata_value FROM app_metadata WHERE metadata_key = ?',
			args: ['database_generation']
		});
		const databaseGeneration = generationResult.rows[0]?.metadata_value;
		if (typeof databaseGeneration !== 'string' || !databaseGeneration) {
			throw new Error('Database generation metadata could not be initialized');
		}

		return {
			getDatabaseGeneration() {
				return databaseGeneration;
			},
			async saveTopic(authorName, content, requestId = null) {
				if (!requestId) {
					const result = await client.execute({
						sql: 'INSERT INTO topics (author_name, content, request_id) VALUES (?, ?, NULL)',
						args: [authorName, content]
					});
					const topicId = Number(result.lastInsertRowid);
					const topic = await client.execute({
						sql: 'SELECT id, author_name AS authorName, content FROM topics WHERE id = ?',
						args: [topicId]
					});
					if (!topic.rows[0]) throw new Error('Saved topic could not be retrieved');
					return { ...topic.rows[0], id: Number(topic.rows[0].id), replayed: false, deleted: false };
				}

				return withWriteTransaction(client, async (transaction) => {
					const payloadHash = hashTopicPayload(authorName, content);
					const priorResult = await transaction.execute({
						sql: 'SELECT payload_hash AS payloadHash, topic_id AS topicId, is_deleted AS isDeleted FROM topic_create_requests WHERE request_id = ?',
						args: [requestId]
					});
					const priorRequest = priorResult.rows[0];
					if (priorRequest) {
						if (priorRequest.payloadHash !== payloadHash) {
							const error = new Error('Request ID was already used for a different topic');
							error.code = 'REQUEST_ID_CONFLICT';
							throw error;
						}

						let deleted = Number(priorRequest.isDeleted) === 1;
						const topic = await transaction.execute({
							sql: 'SELECT id FROM topics WHERE id = ?',
							args: [priorRequest.topicId]
						});
						if (!topic.rows[0]) {
							deleted = true;
							await transaction.execute({
								sql: 'UPDATE topic_create_requests SET is_deleted = 1 WHERE request_id = ?',
								args: [requestId]
							});
						}
						return {
							id: Number(priorRequest.topicId), authorName, content,
							replayed: true, deleted
						};
					}

					const inserted = await transaction.execute({
						sql: 'INSERT INTO topics (author_name, content, request_id) VALUES (?, ?, ?)',
						args: [authorName, content, requestId]
					});
					const topicId = Number(inserted.lastInsertRowid);
					await transaction.execute({
						sql: 'INSERT INTO topic_create_requests (request_id, payload_hash, topic_id) VALUES (?, ?, ?)',
						args: [requestId, payloadHash, topicId]
					});
					return { id: topicId, authorName, content, replayed: false, deleted: false };
				});
			},
			async getTopics() {
				const result = await client.execute(
					'SELECT id, author_name AS authorName, content, created_at AS createdAt FROM topics ORDER BY id DESC'
				);
				return result.rows.map((row) => ({ ...row, id: Number(row.id) }));
			},
			async deleteTopic(id, authorName) {
				return removeTopic(client, 'DELETE FROM topics WHERE id = ? AND author_name = ?', [id, authorName], id);
			},
			async deleteAnyTopic(id) {
				return removeTopic(client, 'DELETE FROM topics WHERE id = ?', [id], id);
			},
			close() {
				client.close();
			}
		};
	} catch (error) {
		client.close();
		throw error;
	}
}

function removeTopic(client, sql, args, id) {
	return withWriteTransaction(client, async (transaction) => {
		const result = await transaction.execute({ sql, args });
		const deleted = Number(result.rowsAffected) > 0;
		if (deleted) {
			await transaction.execute({
				sql: 'UPDATE topic_create_requests SET is_deleted = 1 WHERE topic_id = ?',
				args: [id]
			});
		}
		return deleted;
	});
}

module.exports = { createDatabase };
