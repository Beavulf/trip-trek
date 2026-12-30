import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LandingView } from "./landing-view";
import { DEFAULT_SHOWCASE } from "./showcase";

describe("режим регистрации на лендинге", () => {
  it("при закрытой регистрации ведёт только на вход", () => {
    const html = renderToStaticMarkup(createElement(LandingView, {
      showcase: { ...DEFAULT_SHOWCASE, registrationEnabled: false },
      inviteCode: "ABCD1234",
    }));
    expect(html).toContain("Регистрация пока закрыта");
    expect(html).toContain("/login?mode=login");
    expect(html).not.toContain("Создайте аккаунт");
    expect(html).not.toContain("mode=register");
  });

  it("обе кнопки регистрации переносят код из ссылки", () => {
    const html = renderToStaticMarkup(createElement(LandingView, {
      showcase: { ...DEFAULT_SHOWCASE, inviteRequired: true },
      inviteCode: "ABCD1234",
    }));
    expect(html.match(/mode=register&amp;code=ABCD1234/g)).toHaveLength(2);
  });
});
