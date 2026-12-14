const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}

function response(payload, status = 200) {
	if (payload && typeof payload === 'object' &&
		(typeof payload.submissionScope === 'string' || Array.isArray(payload.topics)) &&
		typeof payload.databaseGeneration !== 'string') {
		payload = { ...payload, databaseGeneration: 'test-database-generation' };
	}
	return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function element() {
	return {
		textContent: '',
		dataset: {},
		disabled: false,
		hidden: false,
		children: [],
		append(...children) { this.children.push(...children); },
		replaceChildren(...children) { this.children = [...children]; },
		listeners: {},
		addEventListener(eventName, handler) {
			(this.listeners[eventName] ||= []).push(handler);
		},
		dispatch(eventName, event = {}) {
			return Promise.all((this.listeners[eventName] || []).map((handler) => handler(event)));
		}
	};
}

async function createDisplayPage(fetch, { authorName = '初期投稿者', content = '初期本文', sessionStorage, confirm = () => true, withTopicAccess = false } = {}) {
	const form = element();
	form.elements = { authorName: { value: authorName }, content: { value: content } };
	const submitButton = element();
	submitButton.textContent = '送信';
	form.querySelector = () => submitButton;
	const deleteSearchForm = element();
	const searchButton = element();
	deleteSearchForm.querySelector = () => searchButton;
	const elements = {
		'topic-form': form,
		'topic-status': element(),
		'topic-list': element(),
		'topic-delete-search-form': deleteSearchForm,
		'delete-author-name': { value: '' },
		'delete-status': element(),
		'delete-topic-list': element()
	};
	if (withTopicAccess) {
		Object.assign(elements, {
			'topic-access-form': element(),
			'topic-access-section': element(),
			'topic-access-status': element(),
			'topic-list-pin': { value: '' },
			'topic-section': element(),
			'delete-section': element(),
			'topic-fullscreen-open': element(),
			'topic-presentation': element(),
			'topic-presentation-text': element(),
			'topic-presentation-author': element(),
			'topic-presentation-count': element(),
			'topic-previous': element(),
			'topic-next': element(),
			'topic-fullscreen-close': element()
		});
		elements['topic-access-form'].querySelector = () => element();
		elements['topic-access-section'].hidden = false;
		elements['topic-presentation'].hidden = true;
	}
	const document = {
		getElementById(id) { return elements[id]; },
		createElement() { return element(); }
	};
	const logoutForm = element();
	document.querySelector = () => logoutForm;
	const script = fs.readFileSync(path.join(__dirname, '../frontend/src/js/display.js'), 'utf8');
	new vm.Script(script).runInNewContext({ document, fetch, sessionStorage, window: { confirm } });
	await new Promise((resolve) => setImmediate(resolve));
	return { elements, form, deleteSearchForm, submitButton, searchButton, logoutForm };
}

async function searchFor(page, authorName) {
	page.elements['delete-author-name'].value = authorName;
	await page.deleteSearchForm.dispatch('submit', { preventDefault() {} });
}

function candidateButton(page, content) {
	const candidate = page.elements['delete-topic-list'].children.find((item) => item.children.some((child) => child.textContent === content));
	assert.ok(candidate, `expected a candidate containing ${content}`);
	return candidate.children.find((child) => child.textContent === 'このトピックを削除');
}

test('keeps a newer draft and list when the initial topic load finishes late', async () => {
	const initialLoad = deferred();
	const form = element();
	form.elements = {
		authorName: { value: '花子' },
		content: { value: '送信した話題' }
	};
	const submitButton = element();
	const deleteSearchForm = element();
	deleteSearchForm.querySelector = () => element();
	deleteSearchForm.addEventListener = () => {};
	const elements = {
		'topic-form': form,
		'topic-status': element(),
		'topic-list': element(),
		'topic-delete-search-form': deleteSearchForm,
		'delete-author-name': { value: '' },
		'delete-status': element(),
		'delete-topic-list': element()
	};
	let submitHandler;
	form.querySelector = () => submitButton;
	form.addEventListener = (eventName, handler) => {
		if (eventName === 'submit') submitHandler = handler;
	};
	const document = {
		getElementById(id) { return elements[id]; },
		createElement() { return element(); }
	};
	let topicListRequests = 0;
	let postedBody;
	const fetch = (url, options = {}) => {
		if (url === '/api/session-context') {
			return Promise.resolve(response({ submissionScope: 'test-session' }));
		}
		if (options.method === 'POST') {
			postedBody = JSON.parse(options.body);
			return Promise.resolve(response({ topic: postedBody }, 201));
		}
		topicListRequests += 1;
		if (topicListRequests === 1) return initialLoad.promise;
		return Promise.resolve(response({ topics: [{ authorName: '花子', content: '送信した話題' }] }));
	};
	const script = fs.readFileSync(path.join(__dirname, '../frontend/src/js/display.js'), 'utf8');
	new vm.Script(script).runInNewContext({ document, fetch });

	const submission = submitHandler({ preventDefault() {} });
	form.elements.content.value = '入力中の次の話題';
	await submission;

	assert.equal(postedBody.content, '送信した話題');
	assert.equal(form.elements.content.value, '入力中の次の話題');
	assert.deepEqual(elements['topic-list'].children.map((item) => item.children[1].textContent), ['送信した話題']);

	initialLoad.resolve(response({ topics: [{ authorName: '別の人', content: '古い一覧' }] }));
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(elements['topic-list'].children.map((item) => item.children[1].textContent), ['送信した話題']);
});

test('ignores a rejected initial load after a newer refresh succeeds', async () => {
	const initialLoad = deferred();
	const form = element();
	form.elements = {
		authorName: { value: '花子' },
		content: { value: '投稿' }
	};
	const submitButton = element();
	const deleteSearchForm = element();
	deleteSearchForm.querySelector = () => element();
	deleteSearchForm.addEventListener = () => {};
	const elements = {
		'topic-form': form,
		'topic-status': element(),
		'topic-list': element(),
		'topic-delete-search-form': deleteSearchForm,
		'delete-author-name': { value: '' },
		'delete-status': element(),
		'delete-topic-list': element()
	};
	let submitHandler;
	form.querySelector = () => submitButton;
	form.addEventListener = (_eventName, handler) => { submitHandler = handler; };
	const document = {
		getElementById(id) { return elements[id]; },
		createElement() { return element(); }
	};
	let topicListRequests = 0;
	const fetch = (url, options = {}) => {
		if (url === '/api/session-context') {
			return Promise.resolve(response({ submissionScope: 'test-session' }));
		}
		if (options.method === 'POST') {
			return Promise.resolve(response({ topic: JSON.parse(options.body) }, 201));
		}
		topicListRequests += 1;
		if (topicListRequests === 1) return initialLoad.promise;
		return Promise.resolve(response({ topics: [{ authorName: '花子', content: '投稿' }] }));
	};
	const script = fs.readFileSync(path.join(__dirname, '../frontend/src/js/display.js'), 'utf8');
	new vm.Script(script).runInNewContext({ document, fetch });

	await submitHandler({ preventDefault() {} });
	assert.equal(elements['topic-status'].textContent, '投稿を保存しました。');
	initialLoad.reject(new TypeError('late network failure'));
	await new Promise((resolve) => setImmediate(resolve));

	assert.equal(elements['topic-status'].textContent, '投稿を保存しました。');
	assert.deepEqual(elements['topic-list'].children.map((item) => item.children[1].textContent), ['投稿']);
});

function makeTopic(id, authorName, content) { return { id, authorName, content }; }

test('unlocks the shared list with its separate PIN and presents topics in the visible order', async () => {
	const topics = [makeTopic('8', 'Mina', 'Topic 8'), makeTopic('2', 'Riku', 'Topic 2'), makeTopic('5', 'Aoi', 'Topic 5')];
	let listReads = 0;
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope', topicListUnlocked: false });
		if (url === '/api/topics/unlock') {
			assert.deepEqual(JSON.parse(options.body), { pin: '2468' });
			return response({ unlocked: true });
		}
		if (url === '/api/topics' && !options.method) { listReads += 1; return response({ topics }); }
		throw new Error(`Unexpected request ${url}`);
	}, { withTopicAccess: true });
	assert.equal(listReads, 0);
	assert.equal(page.elements['topic-section'].hidden, true);
	page.elements['topic-list-pin'].value = '2468';
	await page.elements['topic-access-form'].dispatch('submit', { preventDefault() {} });
	assert.equal(page.elements['topic-section'].hidden, false);
	assert.equal(page.elements['delete-section'].hidden, false);
	assert.equal(listReads, 1);
	const visibleOrder = page.elements['topic-list'].children.map((item) => item.children[1].textContent);
	await page.elements['topic-fullscreen-open'].dispatch('click');
	assert.equal(page.elements['topic-presentation'].hidden, false);
	assert.equal(page.elements['topic-presentation-text'].textContent, visibleOrder[0]);
	assert.match(page.elements['topic-presentation-author'].textContent, /投稿者:/);
	await page.elements['topic-next'].dispatch('click');
	assert.equal(page.elements['topic-presentation-text'].textContent, visibleOrder[1]);
	await page.elements['topic-previous'].dispatch('click');
	assert.equal(page.elements['topic-presentation-text'].textContent, visibleOrder[0]);
	await page.elements['topic-fullscreen-close'].dispatch('click');
	assert.equal(page.elements['topic-presentation'].hidden, true);
});

test('prompts for a first topic and disables presentation when the list is empty', async () => {
	const page = await createDisplayPage(async (url) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope', topicListUnlocked: true });
		if (url === '/api/topics') return response({ topics: [] });
		throw new Error(`Unexpected request ${url}`);
	}, { withTopicAccess: true });
	await new Promise((resolve) => setImmediate(resolve));
	assert.match(page.elements['topic-list'].children[0].textContent, /最初のトピックを投稿/);
	assert.equal(page.elements['topic-fullscreen-open'].disabled, true);
});

test('refreshes after concurrent deletes from one author search', async () => {
	let topics = [makeTopic('x', 'A', 'X'), makeTopic('y', 'A', 'Y')];
	const deleteRequests = new Map();
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope' });
		if (url === '/api/topics' && !options.method) return response({ topics: [...topics] });
		if (url === '/api/topics/search') { const { authorName } = JSON.parse(options.body); return response({ topics: topics.filter((topic) => topic.authorName === authorName) }); }
		if (options.method === 'DELETE') return new Promise((resolve) => deleteRequests.set(url, () => { topics = topics.filter((topic) => `/api/topics/${topic.id}` !== url); resolve(response({}, 204)); }));
		throw new Error(`Unexpected request ${url}`);
	});
	await searchFor(page, 'A');
	const [buttonX, buttonY] = page.elements['delete-topic-list'].children.map((item) => item.children[2]);
	const deletingX = buttonX.dispatch('click');
	const deletingY = buttonY.dispatch('click');
	deleteRequests.get('/api/topics/x')(); await deletingX;
	deleteRequests.get('/api/topics/y')(); await deletingY;
	assert.deepEqual(page.elements['delete-topic-list'].children.map((item) => item.children[1]?.textContent).filter(Boolean), []);
});

test('keeps a newer author search when an older delete completes', async () => {
	let topics = [makeTopic('x', 'A', 'X'), makeTopic('b', 'B', 'B topic')];
	let finishDelete;
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope' });
		if (url === '/api/topics' && !options.method) return response({ topics: [...topics] });
		if (url === '/api/topics/search') { const { authorName } = JSON.parse(options.body); return response({ topics: topics.filter((topic) => topic.authorName === authorName) }); }
		if (options.method === 'DELETE') return new Promise((resolve) => { finishDelete = () => { topics = topics.filter((topic) => topic.id !== 'x'); resolve(response({}, 204)); }; });
		throw new Error(`Unexpected request ${url}`);
	});
	await searchFor(page, 'A');
	const deleting = page.elements['delete-topic-list'].children[0].children[2].dispatch('click');
	await searchFor(page, 'B');
	finishDelete(); await deleting;
	assert.deepEqual(page.elements['delete-topic-list'].children.map((item) => item.children[1]?.textContent).filter(Boolean), ['B topic']);
});

test('recovers a failed delete refresh when the user search generation is unchanged', async () => {
	let topics = [makeTopic('x', 'A', 'X')]; let count = 0;
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope' });
		if (url === '/api/topics' && !options.method) return response({ topics: [...topics] });
		if (url === '/api/topics/search') { count += 1; if (count === 2) throw new TypeError('offline'); const { authorName } = JSON.parse(options.body); return response({ topics: topics.filter((topic) => topic.authorName === authorName) }); }
		if (options.method === 'DELETE') { topics = []; return response({}, 204); }
		throw new Error(`Unexpected request ${url}`);
	});
	await searchFor(page, 'A');
	await page.elements['delete-topic-list'].children[0].children[2].dispatch('click');
	const retry = page.elements['delete-status'].children[0]; assert.ok(retry);
	await retry.dispatch('click');
	assert.equal(count, 3);
	assert.deepEqual(page.elements['delete-topic-list'].children.map((item) => item.children[1]?.textContent).filter(Boolean), []);
});

test('offers read-only refresh when a delete response is lost after commit', async () => {
	let topics = [{ id: 'x', authorName: 'A', content: 'X' }];
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope' });
		if (url === '/api/topics' && !options.method) return response({ topics: [...topics] });
		if (url === '/api/topics/search') {
			const { authorName } = JSON.parse(options.body);
			return response({ topics: topics.filter((topic) => topic.authorName === authorName) });
		}
		if (options.method === 'DELETE') {
			topics = [];
			throw new TypeError('connection lost after commit');
		}
		throw new Error(`Unexpected request ${url}`);
	});
	await searchFor(page, 'A');
	const deleteButton = page.elements['delete-topic-list'].children[0].children[2];
	await deleteButton.dispatch('click');
	assert.equal(deleteButton.disabled, true);
	const refreshButton = page.elements['delete-status'].children[0];
	assert.ok(refreshButton);
	await refreshButton.dispatch('click');
	assert.deepEqual(page.elements['delete-topic-list'].children.map((item) => item.children[1]?.textContent).filter(Boolean), []);
});

test('retries a failed post refresh using the saved author name', async () => {
	let topics = [makeTopic('old', 'A', 'Old')]; let count = 0; const authors = [];
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'scope' });
		if (url === '/api/topics' && !options.method) return response({ topics: [...topics] });
		if (url === '/api/topics/search') { const { authorName } = JSON.parse(options.body); authors.push(authorName); count += 1; if (count === 2) throw new TypeError('offline'); return response({ topics: topics.filter((topic) => topic.authorName === authorName) }); }
		if (options.method === 'POST') { const topic = JSON.parse(options.body); topics.push(makeTopic('new', topic.authorName, topic.content)); return response({ topic }, 201); }
		throw new Error(`Unexpected request ${url}`);
	}, { authorName: 'A', content: 'New' });
	await searchFor(page, 'A');
	await page.form.dispatch('submit', { preventDefault() {} });
	const retry = page.elements['topic-status'].children[0]; assert.ok(retry);
	await retry.dispatch('click');
	assert.deepEqual(authors, ['A', 'A', 'A']);
	assert.deepEqual(page.elements['delete-topic-list'].children.map((item) => item.children[1]?.textContent).filter(Boolean), ['Old', 'New']);
});

test('keeps the original request ID after a lost response, a 401, and same-session reload', async () => {
	const values = new Map();
	const sessionStorage = {
		getItem(key) { return values.get(key) ?? null; },
		setItem(key, value) { values.set(key, value); },
		removeItem(key) { values.delete(key); }
	};
	const savedByRequestId = new Map();
	const requestIds = [];
	let firstAttempt = true;
	const createFetch = (scope) => async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: scope });
		if (options.method === 'POST') {
			const request = JSON.parse(options.body);
			requestIds.push(request.requestId);
			savedByRequestId.set(request.requestId, request);
			if (firstAttempt) {
				firstAttempt = false;
				throw new TypeError('response lost after server saved the post');
			}
			if (requestIds.length === 2) return response({ error: 'login required' }, 401);
			return response({ topic: savedByRequestId.get(request.requestId) }, 200);
		}
		if (url === '/api/topics') return response({ topics: [] });
		throw new Error(`Unexpected request ${url}`);
	};

	const originalPage = await createDisplayPage(createFetch('old-session'), {
		authorName: 'A', content: 'Keep this post', sessionStorage
	});
	await originalPage.form.dispatch('submit', { preventDefault() {} });
	const storageKey = 'topic-collection-form.pendingSubmission';
	const storedAfterLostResponse = JSON.parse(sessionStorage.getItem(storageKey));
	assert.ok(storedAfterLostResponse?.requestId, `requests=${requestIds.length}, saved=${sessionStorage.getItem(storageKey)}, status=${originalPage.elements['topic-status'].textContent}`);

	await originalPage.form.dispatch('submit', { preventDefault() {} });
	assert.equal(JSON.parse(sessionStorage.getItem(storageKey)).requestId, storedAfterLostResponse.requestId);
	await originalPage.logoutForm.dispatch('submit', { preventDefault() {} });
	assert.equal(JSON.parse(sessionStorage.getItem(storageKey)).requestId, storedAfterLostResponse.requestId);

	const reloadedPage = await createDisplayPage(createFetch('old-session'), { sessionStorage });
	await reloadedPage.form.dispatch('submit', { preventDefault() {} });
	assert.deepEqual(requestIds, [storedAfterLostResponse.requestId, storedAfterLostResponse.requestId, storedAfterLostResponse.requestId]);
	assert.equal(savedByRequestId.size, 1);
	assert.equal(sessionStorage.getItem(storageKey), null);
});

test('offers discard-and-logout and rejects pending drafts from another session', async () => {
	const values = new Map();
	const sessionStorage = {
		getItem(key) { return values.get(key) ?? null; },
		setItem(key, value) { values.set(key, value); },
		removeItem(key) { values.delete(key); }
	};
	let allowLogout = true;
	const page = await createDisplayPage(async (url, options = {}) => {
		if (url === '/api/session-context') return response({ submissionScope: 'first-session' });
		if (options.method === 'POST') throw new TypeError('response lost');
		if (url === '/api/topics') return response({ topics: [] });
		throw new Error(`Unexpected request ${url}`);
	}, { authorName: 'A', content: 'Private draft', sessionStorage, confirm: () => allowLogout });
	await page.form.dispatch('submit', { preventDefault() {} });
	const storageKey = 'topic-collection-form.pendingSubmission';
	assert.ok(sessionStorage.getItem(storageKey));

	let logoutPrevented = false;
	await page.logoutForm.dispatch('submit', { preventDefault() { logoutPrevented = true; } });
	assert.equal(logoutPrevented, true);
	assert.ok(sessionStorage.getItem(storageKey));

	allowLogout = false;
	logoutPrevented = false;
	await page.logoutForm.dispatch('submit', { preventDefault() { logoutPrevented = true; } });
	assert.equal(logoutPrevented, false);
	assert.equal(sessionStorage.getItem(storageKey), null);

	sessionStorage.setItem(storageKey, JSON.stringify({ authorName: 'A', content: 'Private draft', requestId: 'old-id', scope: 'first-session' }));
	const otherSessionPage = await createDisplayPage(async (url) => {
		if (url === '/api/session-context') return response({ submissionScope: 'other-session' });
		if (url === '/api/topics') return response({ topics: [] });
		throw new Error(`Unexpected request ${url}`);
	}, { authorName: 'New user', content: 'New draft', sessionStorage });
	assert.equal(sessionStorage.getItem(storageKey), null);
	assert.equal(otherSessionPage.form.elements.authorName.value, 'New user');
});
