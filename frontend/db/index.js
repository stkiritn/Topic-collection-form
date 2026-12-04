const { createDatabase } = require('./database');

let database;

function getDatabase() {
	if (!database) database = createDatabase();
	return database;
}

module.exports = {
	saveTopic(authorName, content) {
		return getDatabase().saveTopic(authorName, content);
	},
	getTopics() {
		return getDatabase().getTopics();
	}
};
