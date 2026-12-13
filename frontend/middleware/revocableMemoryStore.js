const session = require('express-session');

class RevocableMemoryStore extends session.MemoryStore {
	constructor() {
		super();
		// Keep tombstones for this MemoryStore's lifetime so delayed requests cannot revive a destroyed ID.
		this.revokedSessionIds = new Map();
	}

	destroy(sessionId, callback) {
		this.revokedSessionIds.set(sessionId, true);
		return super.destroy(sessionId, callback);
	}

	set(sessionId, sessionData, callback) {
		if (this.revokedSessionIds.has(sessionId)) {
			if (callback) setImmediate(callback, null);
			return;
		}
		return super.set(sessionId, sessionData, callback);
	}

	touch(sessionId, sessionData, callback) {
		if (this.revokedSessionIds.has(sessionId)) {
			if (callback) setImmediate(callback, null);
			return;
		}
		return super.touch(sessionId, sessionData, callback);
	}
}

module.exports = { RevocableMemoryStore };
