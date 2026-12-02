import serverModule from "../../server.js";

const { handleWebRequest } = serverModule;

export default async (req) => {
  return handleWebRequest(req);
};

export const config = {
  path: "/api/*"
};
