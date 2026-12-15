import { test, expect } from "@playwright/test";

test("vendor accepts a viewed invitation and submits a partial item quotation", async ({
  page,
}) => {
  const user = {
    id: "u",
    email: "vendor@example.com",
    role: "ORG_STAFF",
    organizationId: "org",
    orgType: "RETAIL",
    businessCategory: "RETAIL",
    orgRole: "ADMIN",
    permissions: ["*"],
    hasVendorAccount: true,
    vendorAccountStatus: "APPROVED",
  };
  await page.context().addCookies([
    {
      name: "business-session",
      value: "mock-session",
      domain: "business.localhost",
      path: "/",
    },
    {
      name: "jesmond_sso_session",
      value: "1",
      domain: "business.localhost",
      path: "/",
    },
  ]);
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user,
        organizationId: user.organizationId,
      }),
    }),
  );
  await page.addInitScript((u) => {
    localStorage.setItem("access_token", "mock-token");
    localStorage.setItem("user", JSON.stringify(u));
  }, user);
  let status = "VIEWED";
  let submitted: any;
  const rfq = {
    id: "rfq-1",
    title: "Coffee supply",
    rfqNumber: "RFQ-1",
    status: "OPEN",
    currency: "AUD",
    attachments: [],
    items: [
      { id: "item-1", title: "Beans", quantity: 3, unitOfMeasure: "BAG" },
      { id: "item-2", title: "Milk", quantity: 2, unitOfMeasure: "L" },
    ],
  };
  await page.route(/\/api\/v1\//, async (route) => {
    const req = route.request();
    const url = req.url();
    let data: any = { items: [], pagination: { totalPages: 1 } };
    if (url.includes("/auth/me")) data = { user };
    else if (url.includes("/rfqs/invitations/recipient-1/accept")) {
      status = "ACCEPTED_TO_QUOTE";
      data = { status };
    } else if (url.includes("/rfqs/invitations/recipient-1/quotations")) {
      submitted = req.postDataJSON();
      status = "QUOTED";
      data = { quoteNumber: "QT-100" };
    } else if (url.includes("/vendor/rfqs/rfq-1"))
      data = {
        id: "recipient-1",
        status,
        profile: { name: "Coffee Vendor" },
        rfq,
      };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(data),
    });
  });
  const host = new URL(
    process.env.PLAYWRIGHT_TEST_BASE_URL ||
      process.env.BASE_URL ||
      "http://localhost:3005",
  );
  host.hostname = "business.localhost";
  await page.goto(`${host.origin}/vendor/rfqs/rfq-1?recipientId=recipient-1`);
  await expect(
    page.getByRole("heading", { name: "Coffee supply" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Accept to quote" }).click();
  await page.getByLabel("Unit price for Beans").fill("12.35");
  await expect(page.getByText("Line total: AUD 37.05")).toBeVisible();
  await page.locator('input[type="datetime-local"]').fill("2099-12-31T12:00");
  await page.getByLabel("Quotation notes").fill("Delivery included");
  await page.getByRole("button", { name: "Submit quotation" }).click();
  await expect(page.getByRole("status")).toContainText("QT-100");
  expect(submitted.items).toHaveLength(1);
  expect(submitted.items[0].unitPriceMinor).toBe(1235);
  expect(submitted.items[0].quantity).toBe(3);
});

test("buyer reviews a quotation and explicitly creates an order", async ({
  page,
}) => {
  const user = {
    id: "buyer",
    email: "buyer@example.com",
    role: "ORG_STAFF",
    organizationId: "org",
    orgRole: "ADMIN",
    permissions: ["*"],
    orgType: "RETAIL",
    businessCategory: "RETAIL",
  };
  await page.context().addCookies([
    {
      name: "business-session",
      value: "mock-session",
      domain: "business.localhost",
      path: "/",
    },
    {
      name: "jesmond_sso_session",
      value: "1",
      domain: "business.localhost",
      path: "/",
    },
  ]);
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user,
        organizationId: user.organizationId,
      }),
    }),
  );
  await page.addInitScript((u) => {
    localStorage.setItem("access_token", "mock-token");
    localStorage.setItem("user", JSON.stringify(u));
  }, user);
  let orders = 0;
  let status = "SUBMITTED";
  const quote = () => ({
    id: "quote-1",
    quoteNumber: "QT-100",
    status,
    version: 1,
    currency: "AUD",
    subtotalMinor: 3705,
    taxMinor: 0,
    totalMinor: 3705,
    validUntil: "2099-12-31T12:00:00Z",
    vendorNotes: "Delivery included",
    profile: { name: "Coffee Vendor" },
    vendorAccount: { organization: { name: "Supplier" } },
    items: [
      {
        id: "line-1",
        itemName: "Beans",
        quantity: 3,
        unitOfMeasure: "BAG",
        unitPriceMinor: 1235,
        lineTotalMinor: 3705,
      },
    ],
  });
  await page.route(/\/api\/v1\//, async (route) => {
    const url = route.request().url();
    let data: any = { items: [] };
    if (url.includes("/auth/me")) data = { user };
    else if (url.includes("/buyer/me"))
      data = {
        buyerEligibility: { isEligible: true, canSubmitRfqAndProcure: true },
      };
    else if (url.includes("accept-and-create-order")) {
      orders++;
      status = "ACCEPTED";
      data = { order: { orderNumber: "PO-1" } };
    } else if (url.includes("/quotations/quote-1")) {
      status = "VIEWED";
      data = quote();
    } else if (url.endsWith("/quotations")) data = [quote()];
    else if (url.includes("/buyer/vendor/rfqs/rfq-1"))
      data = { title: "Coffee supply", rfqNumber: "RFQ-1", status: "QUOTED" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(data),
    });
  });
  const host = new URL(
    process.env.PLAYWRIGHT_TEST_BASE_URL ||
      process.env.BASE_URL ||
      "http://localhost:3005",
  );
  host.hostname = "business.localhost";
  await page.goto(`${host.origin}/buyer/vendor/rfqs/rfq-1`);
  await page.getByRole("button", { name: "Review quotation" }).click();
  await expect(page.getByText("Delivery included")).toBeVisible();
  expect(orders).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Accept quotation and create order" })
    .click();
  await expect(page.getByRole("status")).toContainText("PO-1");
  expect(orders).toBe(1);
});

test("profile selection follows browser history and attachment errors are visible", async ({
  page,
}) => {
  const user = {
    id: "vendor",
    email: "vendor@example.com",
    role: "ORG_STAFF",
    organizationId: "org",
    orgRole: "ADMIN",
    permissions: ["*"],
    hasVendorAccount: true,
    vendorAccountStatus: "APPROVED",
    orgType: "RETAIL",
    businessCategory: "RETAIL",
  };
  await page.context().addCookies([
    {
      name: "business-session",
      value: "mock",
      domain: "business.localhost",
      path: "/",
    },
    {
      name: "jesmond_sso_session",
      value: "1",
      domain: "business.localhost",
      path: "/",
    },
  ]);
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user,
        organizationId: user.organizationId,
      }),
    }),
  );
  await page.addInitScript((u) => {
    localStorage.setItem("access_token", "mock-token");
    localStorage.setItem("user", JSON.stringify(u));
  }, user);
  const rfq = {
    id: "rfq-1",
    title: "Supply",
    rfqNumber: "R1",
    status: "OPEN",
    currency: "AUD",
    items: [
      { id: "item-1", title: "Beans", quantity: 1, unitOfMeasure: "UNIT" },
    ],
    attachments: [{ id: "att-1", fileName: "spec.pdf" }],
  };
  await page.route(/\/api\/v1\//, async (route) => {
    const url = new URL(route.request().url());
    let code = 200;
    let data: any = { items: [], pagination: { totalPages: 1 } };
    if (url.pathname.includes("/auth/me")) data = { user };
    else if (url.pathname.endsWith("/attachments/att-1/download")) {
      if (url.searchParams.get("recipientId") === "one") {
        code = 403;
        data = { message: "Attachment access denied" };
      } else data = { downloadUrl: `${url.origin}/downloaded-spec` };
    } else if (url.pathname.endsWith("/vendor/rfqs/rfq-1")) {
      const id = url.searchParams.get("recipientId");
      data = {
        id,
        status: "ACCEPTED_TO_QUOTE",
        profile: { name: id === "one" ? "Profile One" : "Profile Two" },
        rfq,
      };
    } else if (url.pathname.endsWith("/vendor/rfqs"))
      data = {
        items: [
          {
            id: "one",
            status: "ACCEPTED_TO_QUOTE",
            profile: { name: "Profile One" },
            rfq,
          },
          {
            id: "two",
            status: "ACCEPTED_TO_QUOTE",
            profile: { name: "Profile Two" },
            rfq,
          },
        ],
        pagination: { totalPages: 1 },
      };
    await route.fulfill({
      status: code,
      contentType: "application/json",
      body: JSON.stringify(data),
    });
  });
  const host = new URL(
    process.env.PLAYWRIGHT_TEST_BASE_URL ||
      process.env.BASE_URL ||
      "http://localhost:3005",
  );
  host.hostname = "business.localhost";
  await page.goto(`${host.origin}/vendor/rfqs/rfq-1`);
  await page.getByRole("link", { name: /Profile One/ }).click();
  await expect(page.getByText(/R1.*Profile One/)).toBeVisible();
  await page.getByRole("button", { name: "spec.pdf" }).click();
  await expect(page.getByText("Attachment access denied")).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: /Profile Two/ }).click();
  await expect(page.getByText(/R1.*Profile Two/)).toBeVisible();
  await page.goBack();
  await page.goForward();
  await expect(page.getByText(/R1.*Profile Two/)).toBeVisible();
  await page.route("**/downloaded-spec", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<p>Downloaded specification</p>",
    }),
  );
  await page.getByRole("button", { name: "spec.pdf" }).click();
  await expect(page.getByText("Downloaded specification")).toBeVisible();
});

test("buyer rejects a quotation with a reason", async ({ page }) => {
  const user = {
    id: "buyer",
    email: "buyer@example.com",
    role: "ORG_STAFF",
    organizationId: "org",
    orgRole: "ADMIN",
    permissions: ["*"],
    orgType: "RETAIL",
    businessCategory: "RETAIL",
  };
  await page.context().addCookies([
    {
      name: "business-session",
      value: "mock",
      domain: "business.localhost",
      path: "/",
    },
    {
      name: "jesmond_sso_session",
      value: "1",
      domain: "business.localhost",
      path: "/",
    },
  ]);
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user,
        organizationId: "org",
      }),
    }),
  );
  await page.addInitScript((u) => {
    localStorage.setItem("access_token", "mock-token");
    localStorage.setItem("user", JSON.stringify(u));
  }, user);
  let reason = "";
  const quote = {
    id: "q1",
    quoteNumber: "QT-1",
    status: "VIEWED",
    version: 1,
    currency: "AUD",
    subtotalMinor: 100,
    taxMinor: 0,
    totalMinor: 100,
    validUntil: "2099-01-01T00:00:00Z",
    profile: { name: "Vendor" },
    items: [],
  };
  await page.route(/\/api\/v1\//, async (route) => {
    const req = route.request(),
      url = req.url();
    let data: any = { items: [] };
    if (url.includes("/auth/me")) data = { user };
    else if (url.includes("/buyer/me"))
      data = { buyerEligibility: { isEligible: true } };
    else if (url.endsWith("/reject")) {
      reason = req.postDataJSON().reason;
      data = { status: "REJECTED" };
    } else if (url.endsWith("/quotations/q1")) data = quote;
    else if (url.endsWith("/quotations")) data = [quote];
    else if (url.includes("/buyer/vendor/rfqs/r1"))
      data = { title: "Supply", rfqNumber: "RFQ-1", status: "QUOTED" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(data),
    });
  });
  const host = new URL(
    process.env.PLAYWRIGHT_TEST_BASE_URL ||
      process.env.BASE_URL ||
      "http://localhost:3005",
  );
  host.hostname = "business.localhost";
  await page.goto(`${host.origin}/buyer/vendor/rfqs/r1`);
  await page.getByRole("button", { name: "Review quotation" }).click();
  await page.getByLabel("Rejection reason").fill("Delivery date unsuitable");
  await page.getByRole("button", { name: "Reject quotation" }).click();
  await expect(page.getByRole("status")).toContainText("Quotation rejected");
  expect(reason).toBe("Delivery date unsuitable");
});
