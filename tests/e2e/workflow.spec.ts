import { expect, test } from "@playwright/test";

/**
 * Full user journey in a real browser against running web + worker services:
 * register → workspace → create workflow → add/connect/configure nodes → save →
 * execute → inspect execution history → publish → activate → webhook trigger.
 */
test("build, run, publish and trigger a workflow", async ({ page, request, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const email = `e2e-${Date.now()}@example.com`;
  // 1. Register (creates the workspace)
  await page.goto("/register");
  await page.getByLabel("Full name").fill("E2E User");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill("e2e-password-123");
  await page.getByLabel("Workspace name").fill("E2E Workspace");
  await page.getByRole("button", { name: "Create account" }).click();
  // 2. Workspace + dashboard
  await expect(page.getByText("Overview of E2E Workspace")).toBeVisible();

  // 3. Create workflow
  await page.getByRole("button", { name: "New workflow" }).first().click();
  await expect(page).toHaveURL(/\/workflows\/[0-9a-f-]{36}/);
  const workflowId = page.url().split("/").pop()!;
  await page.getByRole("button", { name: "Add manual trigger" }).click();

  // 4. Add nodes — clicking a library node while a node is selected adds AND connects it (5.)
  await page.getByPlaceholder("Search nodes…").fill("Webhook");
  await page.locator("[draggable=true]", { hasText: "Start the workflow when an HTTP request" }).click();
  await page.getByPlaceholder("Search nodes…").fill("Set");
  // select the manual trigger again, then add Set connected to it
  await page.locator(".react-flow__node", { hasText: "Manual Trigger" }).click();
  await page.locator("[draggable=true]", { hasText: "Set fields on each item" }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  // 6. Configure the Set node
  await page.getByRole("button", { name: "Add field" }).click();
  const row = page.locator(".rounded-lg.border.bg-muted\\/30").first();
  await row.locator("input").first().fill("greeting");
  await row.locator("input").nth(1).fill("Hello {{ upper($workflow.name) }}");

  // close the panel, fit the canvas, then connect the webhook trigger to Set by dragging handles
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.locator(".react-flow__controls-fitview").click();
  const src = page.locator(".react-flow__node", { hasText: "Webhook" }).locator(".react-flow__handle.source");
  const dst = page.locator(".react-flow__node", { hasText: "Set" }).locator(".react-flow__handle.target");
  await src.dragTo(dst);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // name the workflow, 7. save
  const name = page.locator("header input").first();
  await name.fill("E2E flow");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  // 8. Execute
  await page.getByRole("button", { name: "Test workflow" }).click();
  await expect(page.locator("header").getByText("Success")).toBeVisible();
  await page.locator(".react-flow__node", { hasText: "Set" }).click();
  await page.getByRole("tab", { name: /Output/ }).click();
  await expect(page.getByText("Hello E2E FLOW").first()).toBeVisible();

  // 10. Publish, 11. activate
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/Published version 1/)).toBeVisible();
  await page.getByRole("switch").last().click();
  await expect(page.getByText("Workflow is active")).toBeVisible();

  // 12. Verify webhook trigger via the production URL shown in the panel
  await page.locator(".react-flow__node", { hasText: "Webhook" }).click();
  const urlText = await page.locator("code", { hasText: "/api/webhooks/" }).first().textContent();
  expect(urlText).toContain("/api/webhooks/");
  const hookRes = await request.post(urlText!, { data: { from: "e2e" } });
  expect(hookRes.status()).toBe(202);
  const { executionId } = await hookRes.json();

  // 9. Inspect execution history
  await page.goto("/executions");
  await expect(page.locator("table").getByText("E2E flow").first()).toBeVisible();
  await page.goto(`/executions/${executionId}`);
  await expect(page.getByText("webhook", { exact: false }).first()).toBeVisible();
  await expect(page.locator("main").getByText("Success").first()).toBeVisible({ timeout: 30_000 });

  // dashboard, templates, integrations and settings render without runtime errors
  for (const p of ["/dashboard", "/templates", "/integrations", "/settings?tab=billing", "/workflows"]) {
    await page.goto(p);
    await expect(page.locator("main h1")).toBeVisible();
  }
  expect(workflowId).toMatch(/[0-9a-f-]{36}/);
  expect(baseURL).toBeTruthy();
  expect(errors, `page errors: ${errors.join(" | ")}`).toEqual([]);
});
