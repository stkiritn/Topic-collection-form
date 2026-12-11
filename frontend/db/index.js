const { createDatabase } = require('./database');

let database;

function getDatabase() {
	if (!database) database = createDatabase();
	return database;
}

module.exports = {
	initialize() {
		getDatabase();
	},
	saveTopic(authorName, content) {
		return getDatabase().saveTopic(authorName, content);
	},
	getTopics() {
		return getDatabase().getTopics();
	},
	deleteTopic(id, authorName) {
		return getDatabase().deleteTopic(id, authorName);
	},
	deleteAnyTopic(id) {
		return getDatabase().deleteAnyTopic(id);
	}
};
