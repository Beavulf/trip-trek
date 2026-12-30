import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LoginForm } from "./login-form";

it.each(["login", "register"] as const)("до подключения JS форма %s не отправляет поля через адресную строку", (initialMode) => {
  const html = renderToStaticMarkup(createElement(LoginForm, {
    registrationEnabled: true,
    inviteRequired: false,
    contactTelegram: null,
    initialMode,
    inviteCode: "",
    callbackUrl: "/",
  }));
  expect(html).toMatch(/<form\b[^>]*method="post"/i);
  expect(html).toMatch(/<fieldset\b[^>]*disabled[^>]*>[\s\S]*name="password"/);
  expect(html).toMatch(/<button\b[^>]*type="submit"[^>]*disabled/);
  expect(html).toContain("<noscript>");
});
