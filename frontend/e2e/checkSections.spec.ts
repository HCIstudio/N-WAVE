import { addNode, expect, fitView, test } from "./fixtures";

// A long workflow check comes in sections, by kind or by group, and a
// group's frame and folded node count what it found on the group's steps (#321).
test("lists the check's findings by kind and by group, and opens at a group from its count", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "New Workflow" }).click();
  await page.getByRole("button", { name: "Empty workflow" }).click();
  await expect(page).toHaveURL(/\/workflow\//);

  // Six steps connected to nothing: six warnings.
  const steps = [];
  for (let index = 0; index < 6; index += 1) steps.push(await addNode(page, "Filter lines"));
  await fitView(page);
  await steps[0].click();
  await page.keyboard.down("ControlOrMeta");
  await steps[1].click();
  await page.keyboard.up("ControlOrMeta");
  await page.getByRole("toolbar", { name: "Selected steps" }).getByRole("button", { name: "Group into subworkflow…" }).click();
  const dialog = page.getByRole("dialog", { name: "Group into a subworkflow" });
  await dialog.getByLabel("Name").fill("QC");
  await dialog.getByRole("button", { name: "Group", exact: true }).click();

  // By kind: one section with all six, opened to see them.
  const check = page.getByRole("button", { name: /^Workflow check:/ });
  await expect(check).toHaveAccessibleName("Workflow check: 6 warnings");
  await check.click();
  const list = page.getByRole("region", { name: "Workflow check" });
  const notConnected = list.locator('[data-section="kind:unconnected"]');
  await expect(notConnected.locator("summary")).toContainText("Not connected6 warnings");
  await expect(notConnected.getByRole("listitem")).toHaveCount(0);
  await notConnected.locator("summary").click();
  await expect(notConnected.getByRole("listitem")).toHaveCount(6);

  // By group: the group's two, then the other four.
  await list.getByRole("button", { name: "By group" }).click();
  await expect(list.locator("summary")).toHaveText(["Qc2 warnings", "Not in a group4 warnings"]);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  // The frame counts them; a click opens the check at the group's findings.
  const frame = page.getByRole("region", { name: "Group “Qc”", exact: true });
  await frame.getByRole("button", { name: "2 warnings in group “Qc”: show them" }).click();
  const group = list.locator('[data-section="group:QC"]');
  await expect(group).toHaveAttribute("open", "");
  await expect(group.getByRole("listitem")).toHaveCount(2);
  await page.keyboard.press("Escape");

  // Folded, the group's node counts them too.
  await frame.getByRole("button", { name: "Fold group “Qc”" }).click();
  const folded = page.getByRole("region", { name: "Folded group “Qc”" });
  await folded.getByRole("button", { name: "2 warnings in group “Qc”: show them" }).click();
  await expect(group.getByRole("listitem")).toHaveCount(2);
});
