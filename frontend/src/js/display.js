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
	return [...topics].sort((left, right) => {
		const rankDifference = stableRank(left) - stableRank(right);
		if (rankDifference !== 0) return rankDifference;
		const leftKey = String(left.id ?? `${left.authorName}|${left.content}|${left.createdAt ?? ''}`);
		const rightKey = String(right.id ?? `${right.authorName}|${right.content}|${right.createdAt ?? ''}`);
		return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
	});
}

if (typeof module !== 'undefined' && module.exports) {
	module.exports = { shuffleTopics };
}

function createRequestId(databaseGeneration) {
	if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
		return `${databaseGeneration}-${globalThis.crypto.randomUUID()}`;
	}
	return `${databaseGeneration}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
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
		const topicAccessForm = document.getElementById('topic-access-form');
		const topicAccessSection = document.getElementById('topic-access-section');
		const topicAccessStatus = document.getElementById('topic-access-status');
		const topicListPinInput = document.getElementById('topic-list-pin');
		const topicSection = document.getElementById('topic-section');
		const topicFullscreenOpen = document.getElementById('topic-fullscreen-open');
		const topicPresentation = document.getElementById('topic-presentation');
		const topicPresentationText = document.getElementById('topic-presentation-text');
		const topicPresentationAuthor = document.getElementById('topic-presentation-author');
		const topicPresentationCount = document.getElementById('topic-presentation-count');
		const topicPrevious = document.getElementById('topic-previous');
		const topicNext = document.getElementById('topic-next');
		const topicFullscreenClose = document.getElementById('topic-fullscreen-close');
		const submitButton = form.querySelector('button[type="submit"]');
		const searchButton = deleteSearchForm.querySelector('button[type="submit"]');
		let latestLoadId = 0;
		let latestSearchId = 0;
		let latestBackgroundSearchId = 0;
		let activeSearchName = '';
		let topicsCache = [];
		let pendingSubmission = null;
		let abandonedSubmissionNeedsConfirmation = false;
		let sessionScope = '';
		let databaseGeneration = '';
		let topicsUnlocked = !topicAccessForm;
		let successfulUnlocks = 0;
		let presentationIndex = 0;
		const pendingSubmissionStorageKey = 'topic-collection-form.pendingSubmission';

		function showStatus(element, message, kind = '') {
			element.textContent = message;
			element.dataset.kind = kind;
		}

		function abandonPendingSubmissionForGenerationChange(submission = pendingSubmission) {
			pendingSubmission = null;
			persistPendingSubmission();
			if (submission && typeof submission.authorName === 'string' && typeof submission.content === 'string') {
				form.elements.authorName.value = submission.authorName;
				form.elements.content.value = submission.content;
			}
			form.elements.authorName.disabled = false;
			form.elements.content.disabled = false;
			abandonedSubmissionNeedsConfirmation = true;
			submitButton.textContent = '新しい投稿として送信';
			showStatus(status, 'データベースが切り替わったため、以前の送信は再試行できません。入力内容を確認し、新規投稿として送る場合は送信時に確認してください。', 'error');
		}

		function updateTopicAccessView(unlocked) {
			const wasUnlocked = topicsUnlocked;
			if (!unlocked && wasUnlocked) {
				closeTopicPresentation();
				topicsCache = [];
				renderTopics();
			}
			topicsUnlocked = unlocked;
			if (topicAccessSection) topicAccessSection.hidden = unlocked;
			if (topicSection) topicSection.hidden = !unlocked;
		}

		function closeTopicPresentation() {
			if (!topicPresentation) return;
			topicPresentation.hidden = true;
			document.body?.classList.remove('topic-presentation-open');
			if (screen.orientation?.unlock) screen.orientation.unlock();
			if (document.fullscreenElement === topicPresentation) {
				document.exitFullscreen?.().catch(() => {});
			}
			topicFullscreenOpen?.focus?.();
		}

		function renderTopicPresentation() {
			const orderedTopics = shuffleTopics(topicsCache);
			if (orderedTopics.length === 0) {
				closeTopicPresentation();
				return;
			}
			presentationIndex = Math.max(0, Math.min(presentationIndex, orderedTopics.length - 1));
			const topic = orderedTopics[presentationIndex];
			topicPresentationText.textContent = topic.content;
			topicPresentation.classList.toggle('topic-presentation-medium-text', Array.from(topic.content).length >= 10 && Array.from(topic.content).length <= 50);
			topicPresentation.classList.toggle('topic-presentation-long-text', Array.from(topic.content).length > 50);
			topicPresentationAuthor.textContent = `投稿者: ${topic.authorName}`;
			topicPresentationCount.textContent = `${presentationIndex + 1} / ${orderedTopics.length}`;
			topicPrevious.disabled = presentationIndex === 0;
			topicNext.disabled = presentationIndex === orderedTopics.length - 1;
		}

		function openTopicPresentation() {
			if (!topicsUnlocked || topicsCache.length === 0) return;
			presentationIndex = 0;
			topicPresentation.hidden = false;
			document.body?.classList.add('topic-presentation-open');
			renderTopicPresentation();
			topicFullscreenClose.focus?.();
			if (typeof topicPresentation.requestFullscreen === 'function') {
				topicPresentation.requestFullscreen().then(() => {
					if (window.matchMedia('(max-width: 800px) and (pointer: coarse)').matches) {
						return screen.orientation?.lock?.('landscape').catch(() => {});
					}
				}).catch(() => {});
			}
		}

		if (topicFullscreenOpen && topicPresentation && topicPresentationText && topicPresentationAuthor && topicPresentationCount && topicPrevious && topicNext && topicFullscreenClose) {
			topicFullscreenOpen.addEventListener('click', openTopicPresentation);
			topicFullscreenClose.addEventListener('click', closeTopicPresentation);
			topicPrevious.addEventListener('click', () => {
				presentationIndex -= 1;
				renderTopicPresentation();
			});
			topicNext.addEventListener('click', () => {
				presentationIndex += 1;
				renderTopicPresentation();
			});
			document.addEventListener?.('keydown', (event) => {
				if (topicPresentation.hidden) return;
				if (event.key === 'Escape') closeTopicPresentation();
				if (event.key === 'ArrowLeft' && presentationIndex > 0) {
					presentationIndex -= 1;
					renderTopicPresentation();
				}
				if (event.key === 'ArrowRight' && presentationIndex < shuffleTopics(topicsCache).length - 1) {
					presentationIndex += 1;
					renderTopicPresentation();
				}
			});
		}

		if (topicAccessForm) {
			topicAccessForm.addEventListener('submit', async (event) => {
				event.preventDefault();
				const pinButton = topicAccessForm.querySelector('button[type="submit"]');
				pinButton.disabled = true;
				showStatus(topicAccessStatus, 'アクセスコードを確認しています…');
				try {
					const response = await fetch('/api/topics/unlock', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ pin: topicListPinInput.value })
					});
					const payload = await response.json().catch(() => ({}));
					if (!response.ok) throw new Error(payload.error || '投稿一覧を開けませんでした。');
					successfulUnlocks += 1;
					topicListPinInput.value = '';
					updateTopicAccessView(true);
					showStatus(topicAccessStatus, '投稿一覧を表示します。', 'success');
					try {
						await loadTopics();
					} catch (error) {
						showRefreshAction(status, `一覧を読み込めませんでした。${error.message ? ` ${error.message}` : ''}`);
					}
				} catch (error) {
					topicListPinInput.value = '';
					showStatus(topicAccessStatus, error.message || '投稿一覧を開けませんでした。', 'error');
				} finally {
					pinButton.disabled = false;
				}
			});
		}

		function showRefreshAction(element, message, authorName = '', successMessage = '一覧を更新しました。', searchContext = null, loadList = true, recoveryOptions = {}) {
			element.textContent = message;
			const refreshButton = document.createElement('button');
			refreshButton.type = 'button';
			refreshButton.textContent = recoveryOptions.checkCurrentSession
				? '削除結果を再確認'
				: loadList ? '一覧と検索結果を再読み込み' : '検索結果を再読み込み';
			refreshButton.addEventListener('click', async () => {
				refreshButton.disabled = true;
				const failures = [];
				let currentSearchContext = searchContext;
				let canLoadList = loadList;
				let databaseGenerationChanged = false;
				if (recoveryOptions.checkCurrentSession) {
					canLoadList = false;
					try {
						const response = await fetch('/api/session-context', { cache: 'no-store' });
						const payload = await response.json().catch(() => ({}));
						if (!response.ok || typeof payload.submissionScope !== 'string' || typeof payload.topicListUnlocked !== 'boolean' || typeof payload.databaseGeneration !== 'string' || !payload.databaseGeneration) {
							if (response.status === 401) updateTopicAccessView(false);
							throw new Error(payload.error || '現在のセッションを確認できませんでした。');
						}
						databaseGenerationChanged = Boolean(recoveryOptions.databaseGeneration && recoveryOptions.databaseGeneration !== payload.databaseGeneration);
						databaseGeneration = payload.databaseGeneration;
						if (pendingSubmission && pendingSubmission.databaseGeneration !== databaseGeneration) {
							abandonPendingSubmissionForGenerationChange();
						}
						updateTopicAccessView(payload.topicListUnlocked);
						canLoadList = payload.topicListUnlocked;
					} catch (error) {
						// The author search below remains independently authorized.
						failures.push(`セッション確認: ${error.message || '現在の状態を確認できませんでした。'}`);
					}
				}
				if (canLoadList) {
					try {
						await loadTopics();
					} catch (error) {
						if (error.status === 403 && recoveryOptions.checkCurrentSession) {
							updateTopicAccessView(false);
							canLoadList = false;
						} else {
							failures.push(`共有一覧: ${error.message || '更新に失敗しました。'}`);
						}
					}
				}
				let deletionTargetFound = false;
				if (authorName && searchContext) {
					try {
						const searchIsCurrent = activeSearchName === authorName && latestSearchId === searchContext.userSearchId;
						const results = searchIsCurrent
							? await searchTopicsByName(authorName, { background: true, expectedSearchId: searchContext.userSearchId })
							: await searchTopicsByName(authorName);
						if (!results || !Array.isArray(results.topics)) {
							failures.push('投稿者検索: 検索対象が変更されたため、結果を確認できませんでした。');
						} else {
							if (activeSearchName === authorName) currentSearchContext = { userSearchId: latestSearchId };
							if (recoveryOptions.deletedTopicId !== undefined) {
								if (results.databaseGeneration === recoveryOptions.databaseGeneration) {
									deletionTargetFound = results.topics.some((topic) => String(topic.id) === String(recoveryOptions.deletedTopicId));
								} else {
									databaseGenerationChanged = true;
								}
							}
						}
					} catch (error) {
						failures.push(`投稿者検索: ${error.message || '更新に失敗しました。'}`);
					}
				}
				if (failures.length > 0) {
					const deletionStatus = deletionTargetFound ? '削除対象はまだ検索結果に残っています。' : '';
					const nextRecoveryOptions = databaseGenerationChanged
						? { ...recoveryOptions, databaseGeneration, deletedTopicId: undefined }
						: recoveryOptions;
					const nextSuccessMessage = databaseGenerationChanged
						? '現在の検索結果を再確認しました。表示された投稿を確認してから操作してください。'
						: successMessage;
					showRefreshAction(element, `${deletionStatus} 更新できませんでした。${failures.join(' ')}`, authorName, nextSuccessMessage, currentSearchContext, loadList, nextRecoveryOptions);
				} else if (databaseGenerationChanged) {
					showStatus(element, 'データベースが切り替わりました。新しい検索結果を確認し、操作対象を選び直してください。', 'error');
				} else if (deletionTargetFound) {
					showStatus(element, '削除対象はまだ検索結果に残っています。検索結果から削除を再試行してください。', 'error');
				} else {
					showStatus(element, successMessage, 'success');
				}
			});
			element.append(refreshButton);
		}

		function persistPendingSubmission() {
			if (typeof sessionStorage === 'undefined') return;
			try {
				if (pendingSubmission && sessionScope) {
					sessionStorage.setItem(pendingSubmissionStorageKey, JSON.stringify({ ...pendingSubmission, scope: sessionScope }));
				} else if (!pendingSubmission) {
					sessionStorage.removeItem(pendingSubmissionStorageKey);
				}
			} catch {}
		}

		function hasStoredPendingSubmission() {
			if (typeof sessionStorage === 'undefined') return false;
			try {
				return Boolean(sessionStorage.getItem(pendingSubmissionStorageKey));
			} catch {
				return false;
			}
		}

		function restorePendingSubmission() {
			if (typeof sessionStorage === 'undefined') return;
			try {
				const savedSubmission = JSON.parse(sessionStorage.getItem(pendingSubmissionStorageKey) || 'null');
				if (!savedSubmission) return;
				if (savedSubmission.scope !== sessionScope) {
					sessionStorage.removeItem(pendingSubmissionStorageKey);
					return;
				}
				if (savedSubmission.databaseGeneration !== databaseGeneration) {
					sessionStorage.removeItem(pendingSubmissionStorageKey);
					abandonPendingSubmissionForGenerationChange(savedSubmission);
					return;
				}
				if (typeof savedSubmission.authorName !== 'string' || typeof savedSubmission.content !== 'string' || typeof savedSubmission.requestId !== 'string') {
					sessionStorage.removeItem(pendingSubmissionStorageKey);
					return;
				}
				const { scope, ...request } = savedSubmission;
				pendingSubmission = request;
				persistPendingSubmission();
				form.elements.authorName.value = request.authorName;
				form.elements.content.value = request.content;
				form.elements.authorName.disabled = true;
				form.elements.content.disabled = true;
				submitButton.textContent = '同じ投稿を再試行';
				showRefreshAction(status, '前回の送信結果を確認できません。投稿一覧を確認してください。同じ送信IDで再試行するため、重複登録されません。', '', '投稿一覧を更新しました。必要なら同じ投稿を再試行してください。');
			} catch {}
		}

		submitButton.disabled = true;
		const unlocksAtContextRequest = successfulUnlocks;
		const sessionScopeReady = fetch('/api/session-context', { cache: 'no-store' })
			.then(async (response) => {
				const payload = await response.json().catch(() => ({}));
				if (!response.ok || typeof payload.submissionScope !== 'string' || !payload.submissionScope || typeof payload.databaseGeneration !== 'string' || !payload.databaseGeneration) {
					throw new Error(payload.error || 'ログイン情報を確認できませんでした。');
				}
				const databaseGenerationChanged = Boolean(databaseGeneration && databaseGeneration !== payload.databaseGeneration);
				databaseGeneration = payload.databaseGeneration;
				sessionScope = payload.submissionScope;
				if (databaseGenerationChanged && pendingSubmission && pendingSubmission.databaseGeneration !== databaseGeneration) {
					abandonPendingSubmissionForGenerationChange();
				}
				restorePendingSubmission();
				if (topicAccessForm) {
					if (successfulUnlocks === unlocksAtContextRequest) updateTopicAccessView(payload.topicListUnlocked === true);
					if (topicsUnlocked) {
						loadTopics().catch((error) => showRefreshAction(status, `一覧を読み込めませんでした。${error.message ? ` ${error.message}` : ''}`));
					}
				}
				submitButton.disabled = false;
				return true;
			})
			.catch((error) => {
				showStatus(status, error.message || 'ログイン情報を確認できませんでした。', 'error');
				return false;
			});

		const logoutForm = document.querySelector?.('form[action="/logout"]');
		if (logoutForm) {
			logoutForm.addEventListener('submit', (event) => {
				if (pendingSubmission || hasStoredPendingSubmission()) {
					if (window.confirm('送信結果が未確定の投稿があります。OK: ログアウトをやめて、この画面で同じ投稿を再試行する。キャンセル: 保留中の投稿を破棄してログアウトする。')) {
						event.preventDefault();
						return;
					}
					pendingSubmission = null;
					persistPendingSubmission();
				}
			});
		}

		function renderTopics() {
			topicList.replaceChildren();
			const topics = shuffleTopics(topicsCache);
			if (topicFullscreenOpen) topicFullscreenOpen.disabled = topics.length === 0;
			if (topics.length === 0) {
				if (topicPresentation && !topicPresentation.hidden) renderTopicPresentation();
				const emptyItem = document.createElement('li');
				emptyItem.textContent = 'トピックはまだありません。最初のトピックを投稿してください。';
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
			if (topicPresentation && !topicPresentation.hidden) renderTopicPresentation();
		}

		function renderDeleteCandidates(topics, authorName, searchId, resultDatabaseGeneration) {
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
					let deleteResponseReceived = false;
					try {
						const response = await fetch(`/api/topics/${encodeURIComponent(topic.id)}`, {
							method: 'DELETE',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ authorName, databaseGeneration: resultDatabaseGeneration })
						});
						deleteResponseReceived = true;
						const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
						if (!response.ok) {
							const error = new Error(payload.error || '削除できませんでした。');
							error.status = response.status;
							throw error;
						}
						try {
							if (topicsUnlocked) await loadTopics();
							if (searchId !== latestSearchId || activeSearchName !== authorName) return;
							const refreshed = await searchTopicsByName(authorName, { background: true, expectedSearchId: searchId });
							if (refreshed && searchId === latestSearchId && activeSearchName === authorName) {
								showStatus(deleteStatus, 'トピックを削除しました。', 'success');
							}
						} catch {
							if (searchId === latestSearchId && activeSearchName === authorName) {
								showRefreshAction(
									deleteStatus,
									'トピックは削除されましたが、更新に失敗しました。',
									authorName,
									topicsUnlocked ? '削除後の一覧と検索結果を更新しました。' : '削除後の検索結果を更新しました。',
									{ userSearchId: searchId },
									topicsUnlocked,
									{ checkCurrentSession: true, deletedTopicId: topic.id, databaseGeneration: resultDatabaseGeneration }
								);
							}
						}
					} catch (error) {
						if (searchId === latestSearchId && activeSearchName === authorName) {
							if (!deleteResponseReceived || error.status >= 500) {
								showRefreshAction(
									deleteStatus,
									'削除結果を確認できません。削除された可能性があります。',
									authorName,
									'削除結果を確認しました。',
									{ userSearchId: searchId },
									topicsUnlocked,
									{ checkCurrentSession: true, deletedTopicId: topic.id, databaseGeneration: resultDatabaseGeneration }
								);
							} else {
								showStatus(deleteStatus, error.message || '削除に失敗しました。', 'error');
								deleteButton.disabled = false;
							}
						}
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
			if (!response.ok) {
				const error = new Error(payload.error || 'トピックを読み込めませんでした。');
				error.status = response.status;
				throw error;
			}
			if (!Array.isArray(payload.topics)) throw new Error('トピック一覧の形式が正しくありません。');
			topicsCache = payload.topics;
			renderTopics();
		}

		async function searchTopicsByName(authorName, { background = false, expectedSearchId } = {}) {
			let searchId = expectedSearchId;
			if (background) {
				if (searchId !== latestSearchId || activeSearchName !== authorName) return false;
			} else {
				searchId = ++latestSearchId;
				activeSearchName = authorName;
				latestBackgroundSearchId += 1;
				searchButton.disabled = true;
				deleteTopicList.replaceChildren();
				showStatus(deleteStatus, '検索しています…');
			}
			const backgroundSearchId = background ? ++latestBackgroundSearchId : null;
			const isCurrentSearch = () => searchId === latestSearchId && activeSearchName === authorName &&
				(!background || backgroundSearchId === latestBackgroundSearchId);
			try {
				const response = await fetch('/api/topics/search', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ authorName })
				});
				const payload = await response.json().catch(() => ({}));
				if (!isCurrentSearch()) return false;
				if (!response.ok) throw new Error(payload.error || 'トピックを検索できませんでした。');
				if (!Array.isArray(payload.topics)) throw new Error('検索結果の形式が正しくありません。');
				if (typeof payload.databaseGeneration !== 'string' || !payload.databaseGeneration) {
					throw new Error('検索結果にデータベース世代情報がありません。');
				}
				renderDeleteCandidates(payload.topics, authorName, searchId, payload.databaseGeneration);
				if (isCurrentSearch()) {
					if (payload.topics.length === 0) {
						showStatus(deleteStatus, '該当するトピックはありません。');
					} else {
						showStatus(deleteStatus, `${payload.topics.length}件のトピックが見つかりました。`, 'success');
					}
				}
				return { topics: payload.topics, databaseGeneration: payload.databaseGeneration };
			} catch (error) {
				if (!isCurrentSearch()) return false;
				throw error;
			} finally {
				if (!background && isCurrentSearch()) searchButton.disabled = false;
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
			if (abandonedSubmissionNeedsConfirmation) {
				const confirmed = window.confirm('以前の送信結果は新しいデータベースでは確認・再試行できません。以前の投稿が削除済みでも、この内容を新しい投稿として登録する可能性があります。内容を確認し、新規投稿として送信しますか？');
				if (!confirmed) return;
				abandonedSubmissionNeedsConfirmation = false;
				submitButton.textContent = '送信';
			}
			showStatus(status, '');
			submitButton.disabled = true;
			const authorInput = form.elements.authorName;
			const contentInput = form.elements.content;
			const formSnapshot = { authorName: authorInput.value, content: contentInput.value };
			if (!await sessionScopeReady) {
				submitButton.disabled = false;
				return;
			}
			const submitted = pendingSubmission
				? { authorName: pendingSubmission.authorName, content: pendingSubmission.content }
				: formSnapshot;
			if (!pendingSubmission || pendingSubmission.authorName !== submitted.authorName || pendingSubmission.content !== submitted.content) {
				pendingSubmission = { ...submitted, requestId: createRequestId(databaseGeneration), databaseGeneration };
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
					if (topicsUnlocked) await loadTopics();
					if (searchNameAtSubmit && latestSearchId === searchIdAtSubmit && activeSearchName === searchNameAtSubmit) {
						await searchTopicsByName(searchNameAtSubmit, { background: true, expectedSearchId: searchIdAtSubmit });
					}
				} catch {
					const searchStillCurrent = latestSearchId === searchIdAtSubmit && activeSearchName === searchNameAtSubmit;
					const currentSearchName = searchStillCurrent ? searchNameAtSubmit : '';
					const searchContext = searchStillCurrent && currentSearchName ? { userSearchId: searchIdAtSubmit } : null;
					showRefreshAction(status, '投稿は保存されましたが、一覧を更新できませんでした。', currentSearchName, '一覧を更新しました。', searchContext, topicsUnlocked);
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
				} else if (error.status === 401) {
					submitButton.textContent = '同じ投稿を再試行';
					persistPendingSubmission();
					showStatus(status, '認証が必要です。再ログイン後、同じ投稿を再試行してください。', 'error');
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

		if (!topicAccessForm) {
			loadTopics().catch((error) => showStatus(status, error.message || 'トピックを読み込めませんでした。', 'error'));
		}
	}
}
