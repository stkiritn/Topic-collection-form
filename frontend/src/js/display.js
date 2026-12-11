function shuffleTopics(topics, random) {
	if (random) {
		const shuffled = [...topics];
		for (let index = shuffled.length - 1; index > 0; index -= 1) {
			const otherIndex = Math.floor(random() * (index + 1));
			[shuffled[index], shuffled[otherIndex]] = [shuffled[otherIndex], shuffled[index]];
		}
		return shuffled;
	}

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

function createRequestId() {
	if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
		return globalThis.crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

if (typeof document !== 'undefined') {
	const form = document.getElementById('topic-form');
	if (form) {
		const status = document.getElementById('topic-status');
		const topicList = document.getElementById('topic-list');
		const deleteSearchForm = document.getElementById('topic-delete-search-form');
		const deleteNameInput = document.getElementById('delete-author-name');
		const deleteStatus = document.getElementById('delete-status');
		const deleteTopicList = document.getElementById('delete-topic-list');
		const submitButton = form.querySelector('button[type="submit"]');
		const searchButton = deleteSearchForm.querySelector('button[type="submit"]');
		let latestLoadId = 0;
		let latestSearchId = 0;
		let activeSearchName = '';
		let topicsCache = [];
		let pendingSubmission = null;
		const pendingSubmissionStorageKey = 'topic-collection-form.pendingSubmission';

		function showStatus(element, message, kind = '') {
			element.textContent = message;
			element.dataset.kind = kind;
		}

		function showRefreshAction(element, message, authorName = '', successMessage = '一覧を更新しました。') {
			element.textContent = message;
			const refreshButton = document.createElement('button');
			refreshButton.type = 'button';
			refreshButton.textContent = '一覧を再読み込み';
			refreshButton.addEventListener('click', async () => {
				refreshButton.disabled = true;
				try {
					await loadTopics();
					if (authorName && activeSearchName === authorName) await searchTopicsByName(authorName);
					showStatus(element, successMessage, 'success');
				} catch (error) {
					showRefreshAction(element, `一覧を更新できませんでした。${error.message ? ` ${error.message}` : ''}`, authorName);
				}
			});
			element.append(refreshButton);
		}

		function persistPendingSubmission() {
			if (typeof sessionStorage === 'undefined') return;
			try {
				if (pendingSubmission) {
					sessionStorage.setItem(pendingSubmissionStorageKey, JSON.stringify(pendingSubmission));
				} else {
					sessionStorage.removeItem(pendingSubmissionStorageKey);
				}
			} catch {}
		}

		if (typeof sessionStorage !== 'undefined') {
			try {
				const savedSubmission = JSON.parse(sessionStorage.getItem(pendingSubmissionStorageKey) || 'null');
				if (savedSubmission && typeof savedSubmission.authorName === 'string' && typeof savedSubmission.content === 'string' && typeof savedSubmission.requestId === 'string') {
					pendingSubmission = savedSubmission;
					form.elements.authorName.value = savedSubmission.authorName;
					form.elements.content.value = savedSubmission.content;
					form.elements.authorName.disabled = true;
					form.elements.content.disabled = true;
					submitButton.textContent = '同じ投稿を再試行';
					showRefreshAction(status, '前回の送信結果を確認できません。投稿一覧を確認してください。同じ送信IDで再試行するため、重複登録されません。', '', '投稿一覧を更新しました。必要なら同じ投稿を再試行してください。');
				}
			} catch {}
		}

		function renderTopics() {
			topicList.replaceChildren();
			const topics = shuffleTopics(topicsCache);
			if (topics.length === 0) {
				const emptyItem = document.createElement('li');
				emptyItem.textContent = 'まだトピックはありません。';
				topicList.append(emptyItem);
				return;
			}

			for (const topic of topics) {
				const item = document.createElement('li');
				const author = document.createElement('strong');
				const content = document.createElement('p');
				author.textContent = topic.authorName;
				content.textContent = topic.content;
				item.append(author, content);
				topicList.append(item);
			}
		}

		function renderDeleteCandidates(topics, authorName, searchId) {
			deleteTopicList.replaceChildren();
			const candidates = topics;
			if (candidates.length === 0) {
				const emptyItem = document.createElement('li');
				emptyItem.textContent = 'その投稿者名のトピックは見つかりませんでした。';
				deleteTopicList.append(emptyItem);
				return;
			}

			for (const topic of candidates) {
				const item = document.createElement('li');
				const author = document.createElement('strong');
				const content = document.createElement('p');
				const deleteButton = document.createElement('button');
				author.textContent = `投稿者: ${topic.authorName}`;
				content.textContent = topic.content;
				deleteButton.type = 'button';
				deleteButton.textContent = 'このトピックを削除';
				deleteButton.addEventListener('click', async () => {
					if (searchId !== latestSearchId || activeSearchName !== authorName) return;
					const confirmation = `投稿者: ${topic.authorName}\n\n${topic.content}\n\nこのトピックを削除します。よろしいですか？`;
					if (!window.confirm(confirmation)) return;
					deleteButton.disabled = true;
					showStatus(deleteStatus, '削除しています…');
					try {
						const response = await fetch(`/api/topics/${encodeURIComponent(topic.id)}`, {
							method: 'DELETE',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ authorName })
						});
						const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
						if (!response.ok) throw new Error(payload.error || '削除できませんでした。');
						try {
							await loadTopics();
							if (searchId !== latestSearchId || activeSearchName !== authorName) return;
							await searchTopicsByName(authorName);
							if (activeSearchName === authorName) showStatus(deleteStatus, 'トピックを削除しました。', 'success');
						} catch {
							if (searchId === latestSearchId && activeSearchName === authorName) {
								showRefreshAction(deleteStatus, 'トピックは削除されましたが、一覧を更新できませんでした。', authorName);
							}
						}
					} catch (error) {
						if (searchId === latestSearchId && activeSearchName === authorName) {
							showStatus(deleteStatus, error.message || '削除に失敗しました。', 'error');
						}
						deleteButton.disabled = false;
					}
				});
				item.append(author, content, deleteButton);
				deleteTopicList.append(item);
			}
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
			if (!response.ok) throw new Error(payload.error || 'トピックを読み込めませんでした。');
			if (!Array.isArray(payload.topics)) throw new Error('トピック一覧の形式が正しくありません。');
			topicsCache = payload.topics;
			renderTopics();
		}

		async function searchTopicsByName(authorName) {
			const searchId = ++latestSearchId;
			activeSearchName = authorName;
			searchButton.disabled = true;
			deleteTopicList.replaceChildren();
			showStatus(deleteStatus, '検索しています…');
			try {
				const response = await fetch('/api/topics/search', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ authorName })
				});
				const payload = await response.json().catch(() => ({}));
				if (searchId !== latestSearchId) return false;
				if (!response.ok) throw new Error(payload.error || 'トピックを検索できませんでした。');
				if (!Array.isArray(payload.topics)) throw new Error('検索結果の形式が正しくありません。');
				renderDeleteCandidates(payload.topics, authorName, searchId);
				if (payload.topics.length === 0) {
					showStatus(deleteStatus, '該当するトピックはありません。');
				} else {
					showStatus(deleteStatus, `${payload.topics.length}件のトピックが見つかりました。`, 'success');
				}
				return true;
			} catch (error) {
				if (searchId !== latestSearchId) return false;
				throw error;
			} finally {
				if (searchId === latestSearchId) searchButton.disabled = false;
			}
		}

		deleteSearchForm.addEventListener('submit', async (event) => {
			event.preventDefault();
			const authorName = deleteNameInput.value.trim();
			if (!authorName) return;
			const searchRequest = searchTopicsByName(authorName);
			const searchId = latestSearchId;
			try {
				await searchRequest;
			} catch (error) {
				if (searchId === latestSearchId) showStatus(deleteStatus, error.message || '検索に失敗しました。', 'error');
			}
		});

		// 投稿保存
		form.addEventListener('submit', async (event) => {
			event.preventDefault();
			showStatus(status, '');
			submitButton.disabled = true;
			const authorInput = form.elements.authorName;
			const contentInput = form.elements.content;
			const submitted = { authorName: authorInput.value, content: contentInput.value };
			if (!pendingSubmission || pendingSubmission.authorName !== submitted.authorName || pendingSubmission.content !== submitted.content) {
				pendingSubmission = { ...submitted, requestId: createRequestId() };
				persistPendingSubmission();
			}
			const request = pendingSubmission;
			const searchIdAtSubmit = latestSearchId;
			const searchNameAtSubmit = activeSearchName;
			authorInput.disabled = true;
			contentInput.disabled = true;
			let responseReceived = false;
			try {
				const response = await fetch('/api/topics', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(request)
				});
				responseReceived = true;
				const payload = await response.json().catch(() => ({}));
				if (!response.ok) {
					const error = new Error(payload.error || '投稿を保存できませんでした。');
					error.status = response.status;
					throw error;
				}
				pendingSubmission = null;
				persistPendingSubmission();
				authorInput.disabled = false;
				contentInput.disabled = false;
				submitButton.textContent = '送信';
				if (contentInput.value === request.content) contentInput.value = '';
				showStatus(status, '投稿を保存しました。', 'success');
				try {
					await loadTopics();
					if (searchNameAtSubmit && latestSearchId === searchIdAtSubmit && activeSearchName === searchNameAtSubmit) {
						await searchTopicsByName(searchNameAtSubmit);
					}
				} catch {
					const currentSearchName = latestSearchId === searchIdAtSubmit ? searchNameAtSubmit : '';
					showRefreshAction(status, '投稿は保存されましたが、一覧を更新できませんでした。', currentSearchName);
				}
			} catch (error) {
				if (!responseReceived || error.status >= 500) {
					submitButton.textContent = '同じ投稿を再試行';
					showRefreshAction(
						status,
						'送信結果を確認できません。保存済みの可能性があります。投稿一覧を確認してください。同じ送信IDで再試行するため、重複登録されません。',
						'',
						'投稿一覧を更新しました。入力内容を確認し、必要なら同じ投稿を再試行してください。'
					);
				} else {
					pendingSubmission = null;
					persistPendingSubmission();
					authorInput.disabled = false;
					contentInput.disabled = false;
					submitButton.textContent = '送信';
					showStatus(status, error.message || '投稿に失敗しました。', 'error');
				}
			} finally {
				submitButton.disabled = false;
			}
		});

		loadTopics().catch((error) => showStatus(status, error.message || 'トピックを読み込めませんでした。', 'error'));
	}
}
