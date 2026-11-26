import * as web from "../../../../public/goworkora/features/auth/flow.js";

import { requestReauthenticationCode, setAccountPassword } from "./flow";

function fakeAuth(updateError: unknown = null, reauthError: unknown = null) {
  return {
    updateUser: jest.fn(async () => ({ data: { user: null }, error: updateError as never })),
    reauthenticate: jest.fn(async () => ({ error: reauthError as never })),
  };
}

const input = { password: "correct horse battery", confirm: "correct horse battery", email: "ada@example.com", nonce: "" };

describe("setAccountPassword (parity with features/auth/flow.js)", () => {
  it.each([
    ["ok", null, input],
    ["mismatch", null, { ...input, confirm: "different horse battery" }],
    ["too short", null, { ...input, password: "short", confirm: "short" }],
    ["reauthentication needed", { message: "reauthentication_needed", code: "reauthentication_needed" }, input],
    ["bad code", { message: "reauthentication_not_valid" }, { ...input, nonce: "12 34 56" }],
    ["weak", { message: "weak_password" }, input],
    ["same", { message: "same_password" }, input],
  ])("%s", async (_label, error, values) => {
    const native = fakeAuth(error);
    const site = fakeAuth(error);
    const mine = await setAccountPassword(native, values);
    const theirs = await web.setAccountPassword(site, values);
    expect(mine.ok).toBe(theirs.ok);
    if (!mine.ok && !theirs.ok) expect(mine.error).toEqual(theirs.error);
    expect(native.updateUser.mock.calls).toEqual(site.updateUser.mock.calls);
  });

  it("sends the emailed code as the nonce", async () => {
    const auth = fakeAuth();
    await setAccountPassword(auth, { ...input, nonce: "123 456" });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: input.password, nonce: "123456" });
  });
});

describe("requestReauthenticationCode", () => {
  it.each([null, { message: "Email rate limit exceeded", status: 429 }])("matches the web for %p", async (error) => {
    expect(await requestReauthenticationCode(fakeAuth(null, error))).toEqual(await web.requestReauthenticationCode(fakeAuth(null, error)));
  });
});
