const crypto = require('crypto');

function createAuthVersion(appPassword, sessionSecret) {
	if (!appPassword || !sessionSecret) return null;
	return crypto.createHmac('sha256', sessionSecret).update(appPassword).digest('hex');
}

function getCurrentAuthVersion() {
	return createAuthVersion(process.env.APP_PASSWORD, process.env.SESSION_SECRET);
}

module.exports = { createAuthVersion, getCurrentAuthVersion };
