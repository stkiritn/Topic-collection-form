const MAX_AUTHOR_NAME_LENGTH = 50;
const MAX_TOPIC_LENGTH = 500;

function getCharacterLength(value) {
	return Array.from(value).length;
}

function validateTopic(input) {
	if (!input || typeof input !== 'object' || Array.isArray(input)) {
		return { ok: false, error: '投稿データを正しく送信してください。' };
	}
	if (typeof input.authorName !== 'string' || input.authorName.trim() === '') {
		return { ok: false, error: '投稿者名を入力してください。' };
	}
	if (typeof input.content !== 'string' || input.content.trim() === '') {
		return { ok: false, error: 'トピックを入力してください。' };
	}

	const authorName = input.authorName.trim();
	const content = input.content.trim();
	if (getCharacterLength(authorName) > MAX_AUTHOR_NAME_LENGTH) {
		return { ok: false, error: `投稿者名は${MAX_AUTHOR_NAME_LENGTH}文字以内で入力してください。` };
	}
	if (getCharacterLength(content) > MAX_TOPIC_LENGTH) {
		return { ok: false, error: `トピックは${MAX_TOPIC_LENGTH}文字以内で入力してください。` };
	}

	return { ok: true, topic: { authorName, content } };
}

module.exports = { MAX_AUTHOR_NAME_LENGTH, MAX_TOPIC_LENGTH, validateTopic };
