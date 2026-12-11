import { test, expect, type Page } from "@playwright/test";

/** Receipt scanning and item claiming, against a small in-memory stand-in for the API. */

const CODE = "receipt1";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function mockApi(page: Page, options: { scanFails?: boolean } = {}) {
  const state = { bill: null as Record<string, unknown> | null, scans: [] as Record<string, string>[], claims: [] as unknown[] };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/receipts/scan") {
      state.scans.push(request.postDataJSON());
      if (options.scanFails) {
        await route.fulfill({ status: 503, json: { detail: "Receipt scanning is not available. You can add the items yourself." } });
        return;
      }
      await route.fulfill({
        json: {
          merchant: "Café Uiltje",
          currency: "EUR",
          charges: 0,
          printed_total: 33.75,
          items: [
            { name: "Tea", original_name: "Thee", quantity: 1, total_price: "3.75" },
            { name: "Swinkels on tap", original_name: "Tap Swinkels", quantity: 4, total_price: "20.00" },
          ],
        },
      });
    } else if (path === "/api/receipts") {
      const body = request.postDataJSON();
      state.bill = {
        ...body,
        photo: undefined,
        id: "b",
        short_code: CODE,
        num_people: null,
        participant_names: null,
        has_photo: false,
        amount: body.items.reduce((s: number, i: { total_price: number }) => s + i.total_price, body.charges + body.tip),
        items: body.items.map((i: object, n: number) => ({ id: `i${n}`, original_name: null, ...i })),
        participants: [],
      };
      await route.fulfill({ status: 201, json: { ...state.bill, host_token: "secret" } });
    } else if (path.endsWith("/join")) {
      const body = request.postDataJSON();
      state.claims.push(body);
      const participant = {
        id: "p1", name: body.name, claims: body.claims, share_amount_fiat: 13.75, share_amount_msats: 14_000_000,
        status: "invoice_created", bolt11_invoice: "lnbc1example", verifiable: false, verified: false,
      };
      (state.bill as { participants: unknown[] }).participants = [participant];
      await route.fulfill({ status: 201, json: { participant, bolt11_invoice: "lnbc1example" } });
    } else {
      await route.fulfill({ json: state.bill });
    }
  });
  return state;
}

test("host scans a receipt and a guest pays for their items", async ({ page }) => {
  const state = await mockApi(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Scan a receipt" }).click();
  await page.getByLabel("Show items in").selectOption("English");
  await page.getByLabel("Choose from Gallery").setInputFiles({ name: "r.png", mimeType: "image/png", buffer: PIXEL });

  // Photos are always re-encoded to JPEG, which strips the metadata.
  await expect(page.getByRole("heading", { name: "Check the Receipt" })).toBeVisible();
  expect(state.scans[0].photo.startsWith("/9j/")).toBe(true);
  expect(state.scans[0].language).toBe("English");

  // The scan missed a line, so the host is warned until it is added.
  await expect(page.getByText("The receipt says 33.75 EUR")).toBeVisible();
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("Name of item 3").fill("Nachos");
  await page.getByLabel("Line total of item 3").fill("10,00");
  await expect(page.getByText("The receipt says")).not.toBeVisible();

  await page.getByLabel("Your Lightning Address").fill("host@example.com");
  await page.getByRole("button", { name: "Save & Get Share Link" }).click();
  await expect(page.getByRole("button", { name: "Copy Link" })).toBeVisible();
  await expect(page.getByText("Not claimed yet")).toHaveCount(3);

  // Same link without the host's local storage: the guest view.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole("heading", { name: "What did you have?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay with Lightning" })).toBeDisabled();
  await page.getByLabel("Your name").fill("Alex");
  await page.getByRole("checkbox", { name: /Swinkels/ }).check();
  await page.getByRole("button", { name: "More Swinkels on tap" }).click();
  await page.getByRole("checkbox", { name: /Tea/ }).check();
  await expect(page.getByText("13.75 EUR")).toBeVisible();
  await page.getByRole("button", { name: "Pay with Lightning" }).click();

  await expect(page.getByText("Pay Your Share")).toBeVisible();
  expect(state.claims[0]).toMatchObject({
    name: "Alex",
    claims: [
      { item_id: "i1", quantity: 2, split_between: 1 },
      { item_id: "i0", quantity: 1, split_between: 1 },
    ],
  });

  // Reopening the link brings the guest back to their own invoice.
  await page.reload();
  await expect(page.getByText("Pay Your Share")).toBeVisible();
  await page.getByRole("button", { name: "Change my items" }).click();
  await expect(page.getByRole("checkbox", { name: /Tea/ })).toBeChecked();
});

test("host can type the items when scanning is unavailable", async ({ page }) => {
  await mockApi(page, { scanFails: true });
  await page.goto("/receipt");
  await page.getByLabel("Choose from Gallery").setInputFiles({ name: "r.png", mimeType: "image/png", buffer: PIXEL });
  await expect(page.getByRole("alert")).toContainText("add the items yourself");
  await page.getByRole("button", { name: "Enter the items myself" }).click();
  await expect(page.getByRole("button", { name: "View photo" })).toBeVisible();
  await page.getByLabel("Name of item 1").fill("Soup");
  await page.getByLabel("Line total of item 1").fill("8");
  await page.getByLabel("Your Lightning Address").fill("host@example.com");
  await page.getByRole("button", { name: "Save & Get Share Link" }).click();
  await expect(page.getByText("Soup")).toBeVisible();
});
