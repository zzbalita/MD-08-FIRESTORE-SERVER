// routes/admin.user.route.js
const express = require('express');
const router = express.Router();
const adminUserController = require('../controllers/adminUser.controller');
const authAdmin = require('../middlewares/authAdmin');
const authAdminOrStaff = require('../middlewares/authAdminOrStaff');

// GET /api/admin/users
router.get('/users', authAdminOrStaff, adminUserController.getAllUsers);

// PUT /api/admin/users/:id/status
router.put('/users/:id/status', authAdminOrStaff, adminUserController.updateUserStatus);

// Optional
router.get('/users/:id', authAdminOrStaff, adminUserController.getUserById);
router.delete('/users/:id', authAdmin, adminUserController.deleteUser);

module.exports = router;
