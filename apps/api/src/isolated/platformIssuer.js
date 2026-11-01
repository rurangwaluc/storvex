"use strict";

const {
  ROLES,
  validateRuntimeCredentials,
} = require("./marketplaceRuntimeRoles");

function start(environment = process.env) {
  return validateRuntimeCredentials(
    ROLES.PLATFORM_ISSUER,
    environment
  );
}

if (require.main === module) {
  start();
  console.log("Platform issuer boundary validated; service disabled.");
}

module.exports = Object.freeze({ start });
