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
		replaceChildren(...children) { this.children = [...children]; }
	};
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
	const fetch = (_url, options = {}) => {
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
