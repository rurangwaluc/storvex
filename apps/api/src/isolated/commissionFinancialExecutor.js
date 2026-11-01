"use strict";

const {
  ROLES,
  validateRuntimeCredentials,
} = require("./marketplaceRuntimeRoles");

function start(environment = process.env) {
  return validateRuntimeCredentials(
    ROLES.FINANCIAL_EXECUTOR,
    environment
  );
}

if (require.main === module) {
  start();
  console.log("Commission financial executor boundary validated; service disabled.");
}

module.exports = Object.freeze({ start });
