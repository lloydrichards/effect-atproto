import { Array as Arr, String as Text } from "effect";
import { chromium, type Page } from "playwright";
import { expect, it } from "vitest";
import { startStack } from "./support/stack";

type Stack = Awaited<ReturnType<typeof startStack>>;

type Account = Stack["a"];

function accountUrls(stack: Stack, account: Account) {
  const side = account === stack.a ? "a" : "b";

  return {
    pds: stack.preview
      ? stack.client + "/__preview/pds-" + side
      : account.source.origin,
    issuer: stack.preview
      ? stack.client + "/__preview/issuer-" + side
      : account.issuer,
    signInOrigin: stack.preview ? stack.client : account.issuer,
  };
}

async function signIn(page: Page, stack: Stack, account: Account) {
  const { handle, password } = account;
  const { issuer, pds, signInOrigin } = accountUrls(stack, account);

  const start = async () => {
    await page.getByRole("button", { name: handle, exact: true }).click();
    await page.getByRole("button", { name: "Sign in as " + handle }).click();
  };

  const [resolved, document, par] = await Promise.all([
    page.waitForResponse(
      pds + "/xrpc/com.atproto.identity.resolveHandle?handle=" + handle,
    ),
    page.waitForResponse(pds + "/.well-known/did.json"),
    page.waitForResponse(
      (response) =>
        response.url() === issuer + "/oauth/par" && response.status() === 201,
    ),
    start(),
  ]);

  expect(resolved.ok()).toBe(true);
  expect(document.ok()).toBe(true);
  expect(par.status()).toBe(201);
  await page.waitForURL(
    (url) => url.origin === signInOrigin && url.pathname === "/oauth/authorize",
  );
  await page.locator('input[type="password"]').fill(password);
  await page
    .getByRole("button", { name: /^(sign in|log in|continue|next)$/i })
    .click();

  const [exchange] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === issuer + "/oauth/token" && response.status() === 200,
    ),
    page
      .getByRole("button", { name: /^(allow|authorize|accept|continue)$/i })
      .click(),
  ]);

  expect(exchange.ok()).toBe(true);
  await page.waitForURL(stack.client + "/");
  await page.getByText("Signed in as " + handle, { exact: true }).waitFor();
  expect(await page.locator('input[type="password"]').count()).toBe(0);
}

async function publish(
  page: Page,
  stack: Stack,
  account: Account,
  text: string,
) {
  await page.getByLabel("Post text").fill(text);

  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() ===
          accountUrls(stack, account).pds +
            "/xrpc/com.atproto.repo.createRecord" &&
        response.request().method() === "POST" &&
        response.status() === 200,
    ),
    page.getByRole("button", { name: "Publish post" }).click(),
  ]);

  expect(
    Text.startsWith(
      (await response.request().headerValue("authorization")) ?? "",
      "DPoP ",
    ),
  ).toBe(true);
  expect((await response.request().headerValue("dpop")) !== null).toBe(true);
  await page
    .getByText("Accepted by the PDS for " + account.handle + ".", {
      exact: true,
    })
    .waitFor();
}

it.each(["direct", "forwarded", "https"] as const)(
  "uses %s browser OAuth for both PDSes and the combined timeline",
  async (mode) => {
    const stack = await startStack(mode);

    try {
      const browser = await chromium.launch();

      try {
        const page = await browser.newPage({
          ignoreHTTPSErrors: mode === "https",
        });

        const origins = new Set<string>();
        page.on("request", (request) =>
          origins.add(new URL(request.url()).origin),
        );
        page.setDefaultTimeout(10_000);
        await page.goto(stack.client);
        await page.getByText("No indexed posts yet.").waitFor();
        expect(
          await page.getByRole("button", { name: "Publish post" }).count(),
        ).toBe(0);

        await signIn(page, stack, stack.a);
        await publish(page, stack, stack.a, "OAuth post from Alice");

        const timeline = page.getByRole("region", { name: "AppView timeline" });
        await timeline
          .getByRole("article", { name: stack.a.source.did + " post" })
          .getByText("OAuth post from Alice")
          .waitFor();

        await signIn(page, stack, stack.b);
        await publish(page, stack, stack.b, "OAuth post from Bob");
        await timeline
          .getByRole("article", { name: stack.b.source.did + " post" })
          .getByText("OAuth post from Bob")
          .waitFor();

        expect(await timeline.getByRole("article").count()).toBe(2);

        if (stack.preview) {
          expect(origins).toEqual(new Set([stack.client]));
        } else {
          const cookies = await page.context().cookies(stack.a.issuer);
          const aliceDevice = "pds-" + new URL(stack.a.issuer).port + "-dev-id";
          const bobDevice = "pds-" + new URL(stack.b.issuer).port + "-dev-id";

          expect(Arr.map(cookies, ({ name }) => name)).toEqual(
            expect.arrayContaining([aliceDevice, bobDevice]),
          );
        }

        await page
          .getByRole("button", { name: stack.a.handle, exact: true })
          .click();
        await page
          .getByText("Signed in as " + stack.a.handle, { exact: true })
          .waitFor();

        await page.reload();
        await page
          .getByText("Signed in as " + stack.a.handle, { exact: true })
          .waitFor();
        await timeline.getByText("OAuth post from Bob").waitFor();
        expect(await timeline.getByRole("article").count()).toBe(2);
      } finally {
        await browser.close();
      }
    } finally {
      await stack.stop();
    }
  },
  55_000,
);
