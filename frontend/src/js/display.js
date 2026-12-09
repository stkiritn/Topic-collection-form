function shuffleTopics(topics, random) {
	if (random) {
		const shuffled = [...topics];
		for (let index = shuffled.length - 1; index > 0; index -= 1) {
			const otherIndex = Math.floor(random() * (index + 1));
			[shuffled[index], shuffled[otherIndex]] = [shuffled[otherIndex], shuffled[index]];
		}
		return shuffled;
	}
	// Rank saved topics deterministically so every client with the same list
	// displays the same pseudo-random order.
	function stableRank(topic) {
		const value = String(topic.id ?? `${topic.authorName}\u0000${topic.content}\u0000${topic.createdAt ?? ''}`);
		let hash = 2166136261;
		for (let index = 0; index < value.length; index += 1) {
			hash ^= value.charCodeAt(index);
			hash = Math.imul(hash, 16777619);
		}
		return hash >>> 0;
	}
	return [...topics].sort((left, right) => stableRank(left) - stableRank(right));
}

if (typeof module !== 'undefined' && module.exports) {
	module.exports = { shuffleTopics };
}

if (typeof document !== 'undefined') {
	const form = document.getElementById('topic-form');
	if (form) {
		const status = document.getElementById('topic-status');
		const topicList = document.getElementById('topic-list');
		const submitButton = form.querySelector('button[type="submit"]');
		let latestLoadId = 0;

		function showStatus(message, kind) {
			status.textContent = message;
			status.dataset.kind = kind;
		}

		async function loadTopics() {
			const loadId = ++latestLoadId;
			let response;
			let payload;
			try {
				response = await fetch('/api/topics');
				payload = await response.json().catch(() => ({}));
			} catch (error) {
				if (loadId !== latestLoadId) return;
				throw error;
			}
			if (loadId !== latestLoadId) return;
			if (!response.ok) {
				throw new Error(payload.error || 'トピックを読み込めませんでした。');
			}
			if (!Array.isArray(payload.topics)) {
				throw new Error('トピック一覧の形式が正しくありません。');
			}

			topicList.replaceChildren();
			const topics = shuffleTopics(payload.topics);
			if (topics.length === 0) {
				const emptyItem = document.createElement('li');
				emptyItem.textContent = 'まだトピックはありません。';
				topicList.append(emptyItem);
				return;
			}

			for (const topic of topics) {
				const item = document.createElement('li');
				const author = document.createElement('strong');
				author.textContent = topic.authorName;
				const content = document.createElement('p');
				content.textContent = topic.content;
				item.append(author, content);
				topicList.append(item);
			}
		}

		form.addEventListener('submit', async (event) => {
			event.preventDefault();
			showStatus('', '');
			submitButton.disabled = true;
			const submittedContent = form.elements.content.value;

			try {
				const response = await fetch('/api/topics', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						authorName: form.elements.authorName.value,
						content: submittedContent
					})
				});
				const payload = await response.json().catch(() => ({}));
				if (!response.ok) {
					throw new Error(payload.error || '投稿を保存できませんでした。');
				}

				if (form.elements.content.value === submittedContent) {
					form.elements.content.value = '';
				}
				try {
					await loadTopics();
					showStatus('投稿を保存しました。', 'success');
				} catch {
					showStatus('投稿は保存されましたが、一覧を更新できませんでした。ページを再読み込みしてください。', 'error');
				}
			} catch (error) {
				const message = error instanceof TypeError
					? '通信が切れたため送信結果を確認できません。保存済みの可能性があります。投稿一覧を確認してください。'
					: error.message || '送信に失敗しました。入力内容を確認してください。';
				showStatus(message, 'error');
			} finally {
				submitButton.disabled = false;
			}
		});

		loadTopics().catch((error) => {
			showStatus(error.message || 'トピックを読み込めませんでした。', 'error');
		});
	}
}
