import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NewPasswordField, validatePasswordConfirm } from "./form";

describe("NewPasswordField", () => {
  it("renders password and confirm fields with a shared toggle", () => {
    const html = renderToStaticMarkup(<NewPasswordField />);
    expect(html).toContain(">Password</label>");
    expect(html).toContain('name="password"');
    expect(html).toContain('minLength="10"');
    expect(html).toContain("At least 10 characters.");
    expect(html).toContain(">Confirm password</label>");
    expect(html).toContain('name="confirmPassword"');
    expect(html).toContain("Show passwords");

    const confirmInput = html.match(/<input[^>]*name="confirmPassword"[^>]*>/)?.[0];
    expect(confirmInput).toBeDefined();
    expect(confirmInput).toContain("required");
    expect(confirmInput).toContain('autoComplete="new-password"');
    expect(confirmInput).not.toContain("minLength");
  });

  it("uses the custom label for the confirmation field", () => {
    const html = renderToStaticMarkup(<NewPasswordField label="New password" />);
    expect(html).toContain(">New password</label>");
    expect(html).toContain(">Confirm new password</label>");
  });
});

describe("validatePasswordConfirm", () => {
  const formData = (entries: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(entries)) data.set(key, value);
    return data;
  };

  it("ignores forms without a confirmation field", () => {
    expect(validatePasswordConfirm(formData({ password: "a long passphrase" }))).toBeUndefined();
  });

  it("accepts matching passwords", () => {
    expect(
      validatePasswordConfirm(
        formData({ password: "correct horse battery", confirmPassword: "correct horse battery" })
      )
    ).toBeUndefined();
  });

  it.each([
    ["different text", "correct horse battery", "correct horse staple"],
    ["different case", "correct horse battery", "Correct horse battery"],
    ["trailing space", "correct horse battery", "correct horse battery "],
    ["shorter confirmation", "correct horse battery", "short"],
  ])("rejects mismatched passwords (%s)", (_case, password, confirmPassword) => {
    expect(validatePasswordConfirm(formData({ password, confirmPassword }))).toBe(
      "The passwords do not match."
    );
  });
});
