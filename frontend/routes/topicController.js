const { validateTopic, MAX_AUTHOR_NAME_LENGTH } = require('./topicValidation');

function getAdminName() {
	return typeof process.env.TOPIC_ADMIN_NAME === 'string'
		? process.env.TOPIC_ADMIN_NAME.trim()
		: '';
}

function createTopicController(topicStore) {
	return {
		async listTopics(_req, res) {
			try {
				return res.json({ topics: await topicStore.getTopics() });
			} catch {
				return res.status(500).json({ error: '投稿一覧を読み込めませんでした。時間をおいて再度お試しください。' });
			}
		},
		async searchTopics(req, res) {
			const authorName = typeof req.body?.authorName === 'string' ? req.body.authorName.trim() : '';
			if (!authorName || Array.from(authorName).length > MAX_AUTHOR_NAME_LENGTH) {
				return res.status(400).json({ error: '投稿者名を入力してください。' });
			}

			try {
				const topics = await topicStore.getTopics();
				const databaseGeneration = await topicStore.getDatabaseGeneration();
				const isAdmin = getAdminName() && authorName === getAdminName();
				return res.json({
					topics: isAdmin ? topics : topics.filter((topic) => topic.authorName === authorName),
					databaseGeneration
				});
			} catch {
				return res.status(500).json({ error: 'トピックを検索できませんでした。' });
			}
		},
		async createTopic(req, res) {
			const validation = validateTopic(req.body);
			if (!validation.ok) {
				return res.status(400).json({ error: validation.error });
			}
			if (!Object.hasOwn(req.body, 'requestId') || typeof req.body.requestId !== 'string') {
				return res.status(400).json({ error: '送信IDが不正です。' });
			}
			const requestId = req.body.requestId.trim();
			if (!/^[A-Za-z0-9-]{1,100}$/.test(requestId)) {
				return res.status(400).json({ error: '送信IDが不正です。' });
			}

			try {
				const databaseGeneration = await topicStore.getDatabaseGeneration();
				if (req.body.databaseGeneration !== databaseGeneration || !requestId.startsWith(`${databaseGeneration}-`)) {
					return res.status(409).json({ error: 'データベースが切り替わったため、この送信は再試行できません。内容を確認してから新しい投稿として送信してください。' });
				}
				const topic = await topicStore.saveTopic(validation.topic.authorName, validation.topic.content, requestId);
				if (topic.deleted) {
					return res.status(410).json({ error: 'この送信は処理済みですが、投稿はすでに削除されています。再送しても復元されません。' });
				}
				const savedTopic = { id: topic.id, authorName: topic.authorName, content: topic.content };
				return res.status(topic.replayed ? 200 : 201).json({ topic: savedTopic });
			} catch (error) {
				if (error.code === 'REQUEST_ID_CONFLICT') {
					return res.status(409).json({ error: 'この送信IDは別の投稿ですでに使用されています。' });
				}
				return res.status(500).json({ error: '投稿を保存できませんでした。時間をおいて再度お試しください。' });
			}
		},
		async deleteTopic(req, res) {
			const idText = req.params.id;
			const authorName = typeof req.body?.authorName === 'string' ? req.body.authorName.trim() : '';

			if (!/^[1-9]\d*$/.test(idText) || !Number.isSafeInteger(Number(idText))) {
				return res.status(400).json({ error: 'トピックIDが不正です。' });
			}
			if (!authorName || Array.from(authorName).length > MAX_AUTHOR_NAME_LENGTH) {
				return res.status(400).json({ error: '投稿者名を入力してください。' });
			}

			try {
				const databaseGeneration = await topicStore.getDatabaseGeneration();
				if (req.body?.databaseGeneration !== databaseGeneration) {
					return res.status(409).json({ error: 'データベースが切り替わりました。投稿者名を再検索し、表示された投稿を確認してから削除してください。' });
				}
				const adminName = getAdminName();
				const deleted = adminName && authorName === adminName
					? await topicStore.deleteAnyTopic(Number(idText))
					: await topicStore.deleteTopic(Number(idText), authorName);
				if (!deleted) {
					return res.status(403).json({ error: '投稿者名が一致しないか、トピックが見つかりません。' });
				}
				return res.status(204).end();
			} catch {
				return res.status(500).json({ error: 'トピックを削除できませんでした。' });
			}
		}
	};
}

module.exports = { createTopicController };
