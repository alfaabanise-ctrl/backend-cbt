import express from "express"
import multer from "multer"

import { getContentBySlug, getContentFeed } from '../../controllers/contentController.js'
const router = express.Router();
router.get('/', getContentFeed)
router.get('/:slug',  getContentBySlug)   // optionalAuth: sets req.user if a token is sent, never blocks

export default router