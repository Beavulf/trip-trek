import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { EntryShell } from "./entry-shell";

// Внешний вид проверяется в браузере. Здесь важна серверная разметка до загрузки ресурсов.
vi.mock("./entry.module.css", () => ({ default: {} }));

it("в первом ответе уже есть форма, название приложения и декоративные векторы без загрузки иллюстраций", () => {
  const html = renderToStaticMarkup(createElement(EntryShell, null, createElement("h1", null, "Ваш аккаунт")));
  expect(html).toContain("<h1>Ваш аккаунт</h1>");
  expect(html).toContain("TripTrek");
  expect(html).not.toMatch(/<(?:img|image|canvas)\b|login-bg\.png/);
  const vectors = html.match(/<svg\b[^>]*>/g) ?? [];
  expect(vectors.length).toBeGreaterThan(0);
  for (const tag of vectors) {
    expect(tag).toContain('aria-hidden="true"');
    expect(tag).toContain('focusable="false"');
  }
});
