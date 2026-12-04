const { validateTopic } = require('./topicValidation');

function createTopicController(topicStore) {
	return {
		listTopics(_req, res) {
			try {
				return res.json({ topics: topicStore.getTopics() });
			} catch {
				return res.status(500).json({ error: '投稿一覧を読み込めませんでした。時間をおいて再度お試しください。' });
			}
		},
		createTopic(req, res) {
			const validation = validateTopic(req.body);
			if (!validation.ok) {
				return res.status(400).json({ error: validation.error });
			}

			try {
				const topic = topicStore.saveTopic(validation.topic.authorName, validation.topic.content);
				return res.status(201).json({ topic });
			} catch {
				return res.status(500).json({ error: '投稿を保存できませんでした。時間をおいて再度お試しください。' });
			}
		}
	};
}

module.exports = { createTopicController };
