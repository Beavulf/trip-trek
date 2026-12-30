import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ResetForm } from "./reset-form";

const render = (token: string) => renderToStaticMarkup(
  createElement(ResetForm, { token, loginHref: "/login?mode=login" }),
);

it.each(["", "sample-token"])("до подключения JS форма восстановления %s не отправляет поля", (token) => {
  const html = render(token);
  expect(html).toMatch(/<form\b[^>]*method="post"/i);
  expect(html).toMatch(/<fieldset\b[^>]*disabled[^>]*>/);
  expect(html).toMatch(/<button\b[^>]*type="submit"[^>]*disabled/);
  expect(html).not.toContain("autofocus");
  expect(html).toContain('href="/login?mode=login"');
});

it("при запросе письма поле почты имеет видимую подпись и поддерживает автозаполнение", () => {
  const html = render("");
  expect(html).toContain('for="reset-email"');
  expect(html).toContain('autoComplete="username"');
  expect(html).not.toContain('type="password"');
});

it("в режиме смены пароля нет почты и поля токена, оба пароля имеют подпись", () => {
  const html = render("sample-token");
  expect(html).not.toContain("sample-token");
  expect(html).not.toContain('type="email"');
  expect(html).toContain('for="reset-password"');
  expect(html).toContain('for="reset-repeat"');
  expect(html.match(/autoComplete="new-password"/g)).toHaveLength(2);
  expect(html).toContain("латинская буква");
});
