const { createDatabase } = require('./database');

let databasePromise;

function getDatabase() {
	if (!databasePromise) {
		databasePromise = createDatabase().catch((error) => {
			databasePromise = undefined;
			throw error;
		});
	}
	return databasePromise;
}

module.exports = {
	initialize() {
		return getDatabase();
	},
	async saveTopic(authorName, content, requestId) {
		return (await getDatabase()).saveTopic(authorName, content, requestId);
	},
	async getDatabaseGeneration() {
		return (await getDatabase()).getDatabaseGeneration();
	},
	async getTopics() {
		return (await getDatabase()).getTopics();
	},
	async deleteTopic(id, authorName) {
		return (await getDatabase()).deleteTopic(id, authorName);
	},
	async deleteAnyTopic(id) {
		return (await getDatabase()).deleteAnyTopic(id);
	}
};
