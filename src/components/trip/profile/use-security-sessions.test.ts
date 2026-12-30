import { describe, expect, it } from "vitest";
import { parseSessions } from "./use-security-sessions";

const time = "2030-07-14T01:00:00.000Z";
const here = {id:"a", device:"Firefox", current:true, createdAt:time, lastSeenAt:time, expiresAt:time};
const other = {...here, id:"b", current:false};

describe("Проверка списка устройств", () => {
  it("выбирает текущее устройство по метке, включая одноимённые и любой порядок", () => {
    expect(parseSessions({userId:"me", sessions:[other, here]}, "me")).toEqual({current:here,others:[other]});
  });
  it("не открывает действия для другого пользователя, дубликатов, невалидных дат или неопределённого текущего входа", () => {
    expect(() => parseSessions({userId:"other", sessions:[here]}, "me")).toThrow();
    for (const sessions of [[], [other], [here,{...other,current:true}], [here,{...other,id:"a"}], [{...here, expiresAt:"?"}]]) {
      expect(() => parseSessions({userId:"me",sessions}, "me")).toThrow();
    }
  });
});
