const express = require('express');
const topicStore = require('../db');
const { createTopicController } = require('./topicController');

const router = express.Router();
const controller = createTopicController(topicStore);

router.get('/', controller.listTopics);
router.post('/', controller.createTopic);
router.post('/search', controller.searchTopics);
router.delete('/:id', controller.deleteTopic);

module.exports = router;
