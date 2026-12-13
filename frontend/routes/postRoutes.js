const express = require('express');
const crypto = require('node:crypto');
const topicStore = require('../db');
const { createTopicController } = require('./topicController');
const { createLoginAttemptLimiter } = require('../middleware/loginAttemptLimiter');

const router = express.Router();
const controller = createTopicController(topicStore);
const topicListAttemptLimiter = createLoginAttemptLimiter();

function verifyTopicListPin(candidate, expected) {
	if (typeof candidate !== 'string' || typeof expected !== 'string' || !expected) return false;
	const candidateBytes = Buffer.from(candidate);
	const expectedBytes = Buffer.from(expected);
	return candidateBytes.length === expectedBytes.length && crypto.timingSafeEqual(candidateBytes, expectedBytes);
}

function requireTopicListAccess(req, res, next) {
	if (req.session.topicListUnlocked === true) {
		res.set('Cache-Control', 'no-store');
		return next();
	}
	return res.status(403).json({ error: '投稿一覧のアクセスコードを入力してください。' });
}

router.post('/unlock', (req, res) => {
	if (typeof process.env.TOPIC_LIST_PIN !== 'string' || process.env.TOPIC_LIST_PIN.length === 0) {
		return res.status(503).json({ error: '投稿一覧用のアクセスコードが設定されていません。管理者に連絡してください。' });
	}
	const ip = req.ip;
	const attemptStatus = topicListAttemptLimiter.getStatus(ip);
	if (attemptStatus.locked) {
		const retryAfterSeconds = Math.ceil(attemptStatus.retryAfterMs / 1000);
		res.set('Retry-After', String(retryAfterSeconds));
		return res.status(429).json({ error: 'アクセスコードの入力が制限されています。時間をおいて再試行してください。', retryAfterSeconds });
	}

	if (verifyTopicListPin(req.body?.pin, process.env.TOPIC_LIST_PIN)) {
		topicListAttemptLimiter.reset(ip);
		req.session.topicListUnlocked = true;
		res.set('Cache-Control', 'no-store');
		return res.json({ unlocked: true });
	}

	const failureStatus = topicListAttemptLimiter.recordFailure(ip);
	if (failureStatus.locked) {
		const retryAfterSeconds = Math.ceil(failureStatus.retryAfterMs / 1000);
		res.set('Retry-After', String(retryAfterSeconds));
		return res.status(429).json({ error: 'アクセスコードの入力が制限されています。時間をおいて再試行してください。', retryAfterSeconds });
	}
	return res.status(401).json({ error: 'アクセスコードが違います。' });
});

router.get('/', requireTopicListAccess, controller.listTopics);
router.post('/', controller.createTopic);
router.post('/search', (req, res, next) => {
	const adminName = typeof process.env.TOPIC_ADMIN_NAME === 'string'
		? process.env.TOPIC_ADMIN_NAME.trim()
		: '';
	const authorName = typeof req.body?.authorName === 'string' ? req.body.authorName.trim() : '';
	if (adminName && authorName === adminName) return requireTopicListAccess(req, res, next);
	return next();
}, controller.searchTopics);
router.delete('/:id', controller.deleteTopic);

module.exports = router;
