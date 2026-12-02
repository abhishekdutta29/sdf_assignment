const { handleNodeRequest } = require("../server.js");

module.exports = async (req, res) => {
  return handleNodeRequest(req, res);
};
