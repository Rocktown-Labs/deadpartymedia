import { describe, expect, it } from "vite-plus/test";
import { getErrorMessage } from "@/lib/utils/error";

describe("getErrorMessage", () => {
  it("prefers the API's error body over the bare status message", () => {
    const error = Object.assign(new Error("404 Not Found"), {
      detail: {
        data: { error: "The uploaded flyer could not be found in storage. Upload it again." },
      },
    });
    expect(getErrorMessage(error, "Failed")).toBe(
      "The uploaded flyer could not be found in storage. Upload it again.",
    );
  });

  it("ignores HTML error pages", () => {
    const error = Object.assign(new Error("502 Bad Gateway"), {
      detail: { data: "<html><body>Bad gateway</body></html>" },
    });
    expect(getErrorMessage(error, "Failed")).toBe("502 Bad Gateway");
  });

  it("falls back to the error message, then the fallback", () => {
    expect(getErrorMessage(new Error("Boom"), "Failed")).toBe("Boom");
    expect(getErrorMessage({}, "Failed")).toBe("Failed");
  });
});
