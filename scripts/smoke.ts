/**
 * End-to-end smoke test against a running deployment (web + worker).
 * Usage: BASE_URL=http://localhost:3000 pnpm smoke
 * Covers: register → workspace → create workflow → save → test run → execution history →
 * publish → activate → production webhook → tenant isolation → credentials never leak.
 */
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
let cookie = "";

async function call(method: string, path: string, body?: unknown, jar = true) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", origin: BASE, ...(jar && cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const set = res.headers.get("set-cookie");
  if (set && jar) cookie = set.split(";")[0];
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: res.status, data };
}

function check(cond: unknown, msg: string) {
  if (!cond) throw new Error(`✗ ${msg}`);
  console.log(`✓ ${msg}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitExec(ws: string, id: string) {
  for (let i = 0; i < 60; i++) {
    const r = await call("GET", `/api/w/${ws}/executions/${id}`);
    if (["SUCCESS", "FAILED", "CANCELLED", "WAITING"].includes(r.data.execution?.status)) return r.data.execution;
    await sleep(300);
  }
  throw new Error("execution did not finish");
}

async function main() {
  const email = `smoke-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/register", { name: "Smoke Tester", email, password: "smoke-pass-123", workspaceName: "Smoke WS" });
  check(r.status === 200 && r.data.workspaceId, "register user + workspace");
  const ws = r.data.workspaceId;

  r = await call("GET", "/api/me");
  check(r.data.currentWorkspace?.id === ws && r.data.plan?.id === "pro", "session + 14-day Pro trial");

  r = await call("POST", `/api/w/${ws}/workflows`, { name: "Smoke workflow" });
  check(r.status === 200, "create workflow");
  const wf = r.data.workflow.id;

  const definition = {
    nodes: [
      { id: "t", type: "trigger.manual", typeVersion: 1, name: "Manual", position: { x: 0, y: 0 }, config: { sampleData: { total: 120, customer: "ada" } } },
      { id: "wh", type: "trigger.webhook", typeVersion: 1, name: "Webhook", position: { x: 0, y: 200 }, config: { method: "POST", responseMode: "lastNode" } },
      { id: "if", type: "logic.if", typeVersion: 1, name: "Big order?", position: { x: 300, y: 0 }, config: { conditions: { combinator: "and", conditions: [{ left: "{{ $json.total ?? $json.body.total }}", operator: "gt", right: 100 }] } } },
      { id: "set", type: "data.set", typeVersion: 1, name: "Tag", position: { x: 600, y: 0 }, config: { fields: [{ name: "tag", value: "{{ upper($json.customer ?? $json.body.customer) }}-VIP", type: "string" }] } },
    ],
    edges: [
      { source: "t", target: "if", sourceHandle: "out-0", targetHandle: "in-0" },
      { source: "wh", target: "if", sourceHandle: "out-0", targetHandle: "in-0" },
      { source: "if", target: "set", sourceHandle: "out-0", targetHandle: "in-0" },
    ],
  };
  r = await call("PATCH", `/api/w/${ws}/workflows/${wf}`, { definition });
  check(r.status === 200 && !r.data.issues.some((i: any) => i.severity === "error"), "save draft (validated)");

  r = await call("POST", `/api/w/${ws}/workflows/${wf}/test`, { startNodeId: "t" });
  check(r.status === 200 && r.data.executionId, "start test execution");
  let exe = await waitExec(ws, r.data.executionId);
  check(exe.status === "SUCCESS", `test execution succeeded (${exe.status})`);
  const setNode = exe.nodes.find((n: any) => n.nodeId === "set");
  check(setNode?.output?.[0]?.[0]?.tag === "ADA-VIP", "data flowed through IF and Set with expressions");

  r = await call("GET", `/api/w/${ws}/executions?workflowId=${wf}`);
  check(r.data.executions.length === 1 && r.data.executions[0].isTest, "execution history lists the run");

  r = await call("POST", `/api/w/${ws}/workflows/${wf}/publish`, { notes: "smoke" });
  check(r.status === 200 && r.data.version.version === 1, "publish version 1");
  r = await call("POST", `/api/w/${ws}/workflows/${wf}/activate`, { active: true });
  check(r.data.workflow?.status === "ACTIVE", "activate workflow");

  r = await call("GET", `/api/w/${ws}/workflows/${wf}`);
  const hook = r.data.webhooks.find((h: any) => !h.isTest);
  check(hook, "production webhook registered");
  r = await call("POST", `/api/webhooks/${hook.path}`, { total: 500, customer: "bob" }, false);
  check(r.status === 200 && Array.isArray(r.data) && r.data[0]?.tag === "BOB-VIP", `production webhook returns last node output synchronously (${r.status})`);
  r = await call("GET", `/api/webhooks/${hook.path}`, undefined, false);
  check(r.status === 405, "webhook rejects wrong HTTP method");

  r = await call("POST", `/api/w/${ws}/credentials`, { name: "Secret API", type: "bearerToken", data: { token: "tok-super-secret-999" } });
  check(r.data.saved, "create encrypted credential");
  r = await call("GET", `/api/w/${ws}/credentials`);
  check(!JSON.stringify(r.data).includes("tok-super-secret-999") && r.data.credentials[0].maskedPreview.token.includes("…"), "credential list returns only masked values");

  // tenant isolation: a second user cannot see the first workspace
  const ownerCookie = cookie;
  cookie = "";
  const other = await call("POST", "/api/auth/register", { name: "Other", email: `other-${Date.now()}@example.com`, password: "other-pass-123" });
  check(other.status === 200, `second user registered (${other.status})`);
  r = await call("GET", `/api/w/${ws}/workflows`);
  check(r.status === 404, "other users cannot access the workspace (404)");
  r = await call("GET", `/api/w/${ws}/executions/${exe.id}`);
  check(r.status === 404, "other users cannot read executions");
  cookie = ownerCookie;

  const evil = await fetch(`${BASE}/api/w/${ws}/workflows`, { method: "POST", headers: { "content-type": "application/json", cookie, origin: "https://evil.example" }, body: "{}" });
  check(evil.status === 403, "cross-site POST blocked (CSRF)");

  r = await call("GET", `/api/w/${ws}/dashboard`);
  check(r.data.stats.totalExecutions >= 2 && r.data.stats.activeWorkflows === 1, "dashboard stats");
  console.log("\nAll smoke checks passed");
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
