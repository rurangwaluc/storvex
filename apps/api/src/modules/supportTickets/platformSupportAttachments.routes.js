const express = require("express");

const {
  requirePlatformAuth,
  requirePlatformRole,
} = require("../platform/platform.auth.middleware");

const controller = require("./platformSupportAttachments.controller");

const router = express.Router();

const canUseSupportAttachments = requirePlatformRole(
  "PLATFORM_OWNER",
  "PLATFORM_ADMIN",
  "PLATFORM_SUPPORT"
);

router.post(
  "/upload",
  requirePlatformAuth,
  canUseSupportAttachments,
  controller.createPlatformSupportAttachmentUpload
);

router.get(
  "/:id/download-url",
  requirePlatformAuth,
  canUseSupportAttachments,
  controller.getPlatformSupportAttachmentDownloadUrl
);

module.exports = router;