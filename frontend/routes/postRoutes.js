const express = require('express');
const topicStore = require('../db');
const { createTopicController } = require('./topicController');

const router = express.Router();
const controller = createTopicController(topicStore);

router.get('/', controller.listTopics);
router.post('/', controller.createTopic);

module.exports = router;
