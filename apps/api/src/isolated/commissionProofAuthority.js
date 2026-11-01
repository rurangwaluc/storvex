"use strict";

const {
  ROLES,
  validateRuntimeCredentials,
} = require("./marketplaceRuntimeRoles");

function start(environment = process.env) {
  return validateRuntimeCredentials(
    ROLES.PROOF_AUTHORITY,
    environment
  );
}

if (require.main === module) {
  start();
  console.log("Commission proof authority boundary validated; service disabled.");
}

module.exports = Object.freeze({ start });
