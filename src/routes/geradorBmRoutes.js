'use strict';

const express = require('express');
const { atender } = require('../services/geradorBmService');
const router = express.Router({ mergeParams: true });

// Must run before the global 100 KB JSON parser; original workbooks reach 30 MB.
router.use(express.raw({ type: () => true, limit: '48mb' }));
router.use(atender);

module.exports = router;
