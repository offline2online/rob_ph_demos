// Runs inside the sandbox (see _lib.js for the rules): `run` may use only
// its three arguments.
module.exports = {
  name: "company_brief",
  version: 1,
  description: "The daily 5:00am company brief, the same as the Dashboard's: what shipped, who is working on what, what is blocked or waiting on the account owner, old Staff Kanban backlog, the current release, leads and concepts. The place to start on where things stand and what to focus on.",
  params: [
    { name: "date", type: "string", required: false, description: "An earlier day's brief, YYYY-MM-DD (Sydney). Default: the latest." },
  ],
  run: async function (tools, params, lib) {
    const brief = await tools.get_company_brief(params.date ? { date: params.date } : {});
    return Object.assign({ insight: "company_brief" }, brief);
  },
};
