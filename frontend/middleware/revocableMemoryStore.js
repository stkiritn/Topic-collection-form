const session = require('express-session');
const LEASE_PROPERTY = '__revocableMemoryStoreLeaseId';

class RevocableMemoryStore extends session.MemoryStore {
	constructor() {
		super();
		this.revokedSessionIds = new Set();
		this.activeRequestsBySessionId = new Map();
	}

	get(sessionId, callback) {
		// MemoryStore snapshots the session before its callback runs, so reserve the request first.
		this.activeRequestsBySessionId.set(sessionId, (this.activeRequestsBySessionId.get(sessionId) || 0) + 1);
		if (this.revokedSessionIds.has(sessionId)) {
			return setImmediate(() => {
				this.releaseRequest(sessionId);
				callback(null, undefined);
			});
		}
		return super.get(sessionId, (error, sessionData) => {
			if (error || !sessionData) {
				this.releaseRequest(sessionId);
				return callback(error, sessionData);
			}
			Object.defineProperty(sessionData, LEASE_PROPERTY, {
				value: sessionId,
				enumerable: true,
				configurable: true
			});
			return callback(null, sessionData);
		});
	}

	createSession(req, sessionData) {
		const sessionId = sessionData[LEASE_PROPERTY];
		if (sessionId) delete sessionData[LEASE_PROPERTY];
		const requestSession = super.createSession(req, sessionData);
		if (sessionId) {
			Object.defineProperty(requestSession, LEASE_PROPERTY, { value: sessionId, configurable: true });
		}
		return requestSession;
	}

	bindRequest(req, res) {
		const sessionId = req.session?.[LEASE_PROPERTY];
		if (!sessionId) return;
		delete req.session[LEASE_PROPERTY];
		let released = false;
		const release = () => {
			if (released) return;
			released = true;
			this.releaseRequest(sessionId);
		};
		res.once('finish', release);
		res.once('close', release);
	}

	releaseRequest(sessionId) {
		const activeRequests = this.activeRequestsBySessionId.get(sessionId) || 0;
		if (activeRequests <= 1) {
			this.activeRequestsBySessionId.delete(sessionId);
			// Keep a tombstone only while a request could still save its pre-destroy snapshot.
			this.revokedSessionIds.delete(sessionId);
		} else {
			this.activeRequestsBySessionId.set(sessionId, activeRequests - 1);
		}
	}

	destroy(sessionId, callback) {
		this.revokedSessionIds.add(sessionId);
		const result = super.destroy(sessionId, callback);
		if (!this.activeRequestsBySessionId.has(sessionId)) this.revokedSessionIds.delete(sessionId);
		return result;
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
