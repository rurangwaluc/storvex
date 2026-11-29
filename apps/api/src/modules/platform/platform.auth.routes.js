// backend/src/modules/platform/platform.auth.routes.js

const express = require("express");

const controller = require("./platform.auth.controller");
const { requirePlatformAuth } = require("./platform.auth.middleware");

const router = express.Router();

const otp = require("./platformOwnerOtp.service");
router.post("/otp/request", otp.requestOtp);
router.post("/otp/verify", otp.verifyOtp);
// Legacy password access is disabled unless explicitly retained during migration.
router.post("/login", (req,res,next) => process.env.PLATFORM_OWNER_OTP_ENABLED !== "true" ? controller.platformLogin(req,res,next) : res.status(410).json({code:"PLATFORM_PASSWORD_LOGIN_DISABLED"}));

router.get("/me", requirePlatformAuth, controller.platformMe);

module.exports = router;
